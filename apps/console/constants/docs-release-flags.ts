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
 * The docs-prose half of the release-flag leak guard (AGL-1605).
 *
 * AGL-1600 made it impossible for a flag-gated nav tab to reach a published
 * SCREENSHOT. Nothing stopped the same feature reaching published PROSE, which
 * is how a complete Contacts CRM page — with pricing — went to production for a
 * feature nobody could open (AGL-1601), along with the same claim on five more
 * surfaces (AGL-1603). Both leaks were found by a human reading the site, two
 * and a half weeks before public beta. This registry plus
 * `docs-release-flags.spec.ts` is what replaces that detection mechanism.
 *
 * The mapping "which docs pages document which flagged feature" cannot be
 * inferred: grepping for "contacts" hits `{{contact.firstName}}` merge tags and
 * "contact support", and half the hits are cross-references that are correct
 * precisely because they link to a page that already discloses the rollout. So
 * it is declared here, and the spec's anti-vacuity assertions make an
 * UNDECLARED flag fail rather than pass silently.
 */

import { RELEASE_FLAGS, type ReleaseFlagKey } from '@aglyn/aglyn'

/**
 * The admonition a page that is ABOUT an unreleased feature must open with —
 * `docs/content-and-data/crm/sequences.md` carries it today. Matched on the
 * marker, not on loose prose — "we're working on it" further down the page is
 * not disclosure.
 */
export const ROLLING_OUT_ADMONITION =
  /^:::(?:caution|warning|note|info)\s+Rolling out\s*$/m

/**
 * The admonition a page that is ABOUT a released, `beta`-staged feature must
 * open with (AGL-4052): the feature is open on every plan that includes it
 * and is still changing. The registry's `stage` field is what requires it,
 * and the spec forbids it on every other page, so the label cannot outlive
 * the stage or appear on a feature that has none.
 */
export const BETA_ADMONITION = /^:::note\s+Beta\s*$/m

/**
 * Claims a page may not make about a feature the reader cannot open. The
 * AGL-1601 defect was the first of these: a **Plan availability: Paid** callout
 * attached to a dark console page.
 */
export const PRICE_CLAIM_PATTERNS: readonly {
  readonly name: string
  readonly pattern: RegExp
}[] = [
  {
    name: 'a "Plan availability" admonition',
    pattern: /^:::\w+\s+Plan availability/im,
  },
  { name: 'a price in dollars', pattern: /\$\d/ },
  {
    name: 'a plan-tier band table',
    pattern:
      /^\|\s*\**(?:Free|Starter|Pro|Business|Scale|Advanced|Agency)\**\s*\|/m,
  },
]

export interface FlagDocPage {
  /** Path relative to `apps/docs`. Asserted to exist — a rename must fail. */
  readonly path: string
  /**
   * How this page discloses that the feature is not available yet.
   *
   * - `'admonition'` — the page's SUBJECT is the feature, so it must open with
   *   the `:::caution Rolling out` block.
   * - a regex (or several, all required) — the page covers many features, so
   *   the disclosure sits beside the mention rather than at the top. The
   *   patterns are windowed on purpose: they tie the claim to its
   *   qualification, so deleting the qualification fails even though the words
   *   "rolling out" still appear elsewhere on the page.
   *
   * Read the other way, these are also the assertions that fire when the flag
   * turns ON: a disclosure that still matches an enabled feature is a stale
   * marker, which is exactly how a guard like this goes quietly vacuous.
   */
  readonly disclosure: 'admonition' | readonly RegExp[]
  // An `'admonition'` page is also the one whose top carries the Beta note
  // while its flag is ON and staged `beta` (BETA_ADMONITION): its subject is
  // the feature, so the stage is said where a reader starts. A windowed page
  // is about many features and never carries it.
  /**
   * Whether the whole-file price/plan assertions apply.
   *
   * Only a page whose subject IS the feature can be checked whole-file. An
   * aggregate page (billing, What's New, the docs home) prices the rest of the
   * product in the same file, so a whole-file rule there would either fail
   * forever or have to be defanged. `false` REQUIRES `priceClaimNote`, so the
   * exemption is a reviewed decision rather than a silent default.
   */
  readonly checkNoPriceClaim: boolean
  readonly priceClaimNote?: string
}

/**
 * Flag key → the docs pages that document it.
 *
 * While an entry stays after its flag flips on, the spec asserts the inverse
 * (the disclosure must be gone), which is what stops a rolling-out marker
 * rotting in place on a shipped feature. An entry may instead go in the same
 * change that takes its disclosures down, once no page needs watching.
 */
export const FLAG_DOC_PAGES: Partial<
  Record<ReleaseFlagKey, readonly FlagDocPage[]>
> = {
  // AGL-2974. The flag closes the Sequences console hub and its API routes
  // together, and the one page about it is ABOUT the feature, so it takes the
  // admonition treatment, whole-file. No plan carries the entitlement either,
  // which the price assertions keep the page from implying. The page moved to
  // `sequences.md` with the rename (AGL-3199); the flag key did not.
  release_outreach: [
    {
      path: 'docs/content-and-data/crm/sequences.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
  ],

  // AGL-1860. The flag closes the console PANEL and the chat ROUTE together
  // (a released-off feature 404s), and the one page about it is ABOUT the
  // feature — the admonition treatment, whole-file. While
  // PUBLISHED_ON_IN_PRODUCTION declares the flag ON, the spec reads this entry
  // the other way: the admonition must be absent.
  release_assist: [
    {
      path: 'docs/getting-started/aglyn-assist.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
  ],

  // AGL-2830. The flag reopens video INGRESS only: a video already stored keeps
  // serving whichever way it points. So no page here is ABOUT the flag, and
  // each discloses the pause beside its own upload claim. The windows tie the
  // disclosure to that claim, so deleting it fails even while the word
  // "paused" survives somewhere else on the page.
  release_video_uploads: [
    {
      path: 'docs/content-and-data/media/overview.md',
      disclosure: [
        /## Upload[\s\S]{0,600}\*\*Video uploads are paused\.\*\*/,
        /\| Video \| 200 MB per file \| \*\*Paused\*\* on every plan \|/,
      ],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The media library page carries a `:::info Plan availability` admonition and a per-plan size table for images, documents and storage, which ship on their own plan gates. A whole-file check would fail on those forever.',
    },
    {
      path: 'api/resources/media.md',
      disclosure: [
        /\*\*Video uploads are paused\.\*\*[\s\S]{0,120}video_uploads_paused/,
      ],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The media API page documents the whole resource: reads, image and document uploads, and the storage quota. A plan claim on it belongs to those, not to this flag.',
    },
    {
      path: 'docs/building-sites/besigner/video.md',
      disclosure: [
        /## Choosing the film[\s\S]{0,500}:::note Video uploads are paused/,
      ],
      checkNoPriceClaim: true,
    },
  ],
  // AGL-2824. The flag moves WHERE a stored video's bytes are served from — a
  // configured delivery provider behind a short-lived signed redirect instead
  // of this platform's own media route — and changes nothing a customer sees,
  // chooses or configures, so no customer page describes it. The one page
  // that names it is the self-hosting environment reference, which documents
  // the provider's settings and discloses beside them that the flag ships off.
  release_video_delivery: [
    {
      path: 'docs/developers/self-hosting-environment.md',
      disclosure: [
        /## Video delivery[\s\S]{0,400}`release_video_delivery`\s+flag\s+on\s+for\s+a\s+workspace\s+\(\*\*off\*\*\s+by\s+default/,
      ],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The environment reference documents every setting the product reads, and several state dollar defaults (the AI spend ceilings among them). A price claim there belongs to those settings, not to this flag.',
    },
  ],
  // AGL-2938. The flag closes the AI job routes, and with them the Theme
  // assistant, which asks the jobs route before it shows anything — the first
  // generative surface a customer page describes, which moved this key out of
  // FLAGS_WITHOUT_DOCS. The AI section's page is ABOUT the feature, so it
  // takes the admonition, whole-file; the theme editor's page names the
  // assistant beside its own controls and discloses the rollout there.
  //
  // AGL-2923 gave the feature a whole section, `docs/ai/`, and every page in
  // it is ABOUT a door this same flag closes — so each one is declared here on
  // the same terms rather than left to be spotted by a reader, which is how
  // AGL-1601 was found. `ai-allotments.md` is deliberately NOT here: an
  // allotment is a share of the AI credit pool, and that pool is spent by the
  // released assistant whether or not generation is open.
  // AGL-3780. The operator's own marketing, so no customer page is about it;
  // the one page that names it is the self-host environment reference, an
  // aggregate page, which discloses beside the job that it sends nothing
  // until the flag is on. What a customer is owed is the Privacy Policy,
  // which is why the flag stays off until that is published.
  release_ad_audience_sync: [
    {
      path: 'docs/developers/self-hosting-environment.md',
      disclosure: [
        /### Account-holder ad audiences[\s\S]{0,1600}\*\*It sends nothing until the `release_ad_audience_sync` release flag is on\*\*,\s+and it is off by default\./,
      ],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The self-host environment reference documents every variable the product reads, priced features among them, so a whole-file price check there would fail forever.',
    },
  ],

  release_ai_generative: [
    {
      path: 'docs/ai/overview.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/how-aglyn-ai-builds.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/generate-a-site.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/agency-sites.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/generate-a-form.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/generate-section.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/copy-assist.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/products-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/crm-by-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/automations-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/theme-assist.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    // AGL-2914. Both doors — variants written in the experiment editor, and a
    // finished test read back in words — are widgets this flag closes, so the
    // page is ABOUT the feature and takes the admonition whole-file. A/B
    // testing itself is a Business-and-up entitlement that ships today, and
    // the page states that as a condition; the price assertions are what keep
    // it a condition rather than a plan table.
    {
      path: 'docs/ai/ab-tests-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    // AGL-4052. The rest of the AI section's pages about a door this flag
    // closes, declared when the flag was staged beta so that every one of
    // them carries the Beta note rather than the ones somebody remembered:
    // the guided start and what it builds (its looks and its stock photos),
    // Create with AI on every list, images, functions and variables,
    // marketing, building from the Assist chat, and the AI jobs page. The
    // AI credit, allotment, privacy and business-profile pages describe what
    // the released assistant shares, so they are not about this flag.
    {
      path: 'docs/ai/start-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/site-looks.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/stock-photos.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/create-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/create-images.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/logic-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/marketing-with-ai.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/ai-jobs-and-activity.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/assist-builds.md',
      disclosure: 'admonition',
      checkNoPriceClaim: false,
      priceClaimNote:
        'The Assist build page quotes a shipping rule a merchant might ask for, with its dollar amounts, as an example of a message. It prices nothing the product sells.',
    },
    // AGL-2923 put a full description of the generative add-on on the BILLING
    // page, where a buyer decides. It carried no disclosure and was declared
    // for no flag, so nothing here looked at it while every door it named
    // answered 404. Windowed rather than whole-page: this page is about every
    // add-on, so the disclosure has to be tied to THIS claim or deleting it
    // passes while the word survives beside some other add-on.
    {
      path: 'docs/workspace-and-billing/billing-and-plans/add-ons.md',
      disclosure: [
        /\*\*Generative building is rolling out\.\*\*[\s\S]{0,240}not open in every workspace yet/,
        /\| Aglyn AI \| Generative building \(\*\*rolling out\*\*\)/,
      ],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The add-ons page is the billing page for every add-on: seats, sites, datasets, POS registers and the Event Calendar all state how they charge. A whole-file price check would fail on those forever, and they have their own surfaces in docs/PRICING_SURFACES.md.',
    },
    {
      path: 'docs/building-sites/theme-builder/edit-your-theme.md',
      disclosure: [/## Change it with AI\s+\*\*Rolling out\.\*\* The \*\*Theme assistant\*\*/],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The theme editor page opens with a `:::info Plan availability` admonition for the editor itself, which ships on every plan and has nothing to do with this flag.',
    },
  ],

  // AGL-3976. The flag closes "Bring my site": the ownership and crawl doors
  // (AGL-3974), the import job's admission and each of its waves, and the
  // choice card on Create site. The one page about it is ABOUT the feature,
  // so it takes the admonition, whole-file, and is `unlisted: true` until the
  // flag is on.
  release_ai_site_import: [
    {
      path: 'docs/ai/bring-my-site.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    // The guided start's page names the third card beside the two it
    // documents, and discloses the rollout in the same sentence.
    {
      path: 'docs/ai/start-with-ai.md',
      disclosure: [/\*\*Bring my site\*\* \(rolling out, not yet available\) is a third card/],
      checkNoPriceClaim: true,
    },
  ],

  // AGL-4152. A generative Improve it is a section of the page about Bring my
  // site, which is itself released: the section discloses beside what it says,
  // tied to its heading by the window.
  release_ai_site_import_generative: [
    {
      path: 'docs/ai/bring-my-site.md',
      disclosure: [
        /### A planned, rewritten Improve it[\s\S]{0,60}\*\*A planned, rewritten Improve it is rolling out\*\*,[\s\S]{0,40}may not have it yet\./,
      ],
      checkNoPriceClaim: true,
    },
  ],

  // AGL-3614. The flag closes the organization's Accounting tab, and each of
  // the three guides is ABOUT connecting one ledger to it, so all take the
  // admonition, whole-file. They are also `unlisted: true` until the flag is
  // on, which keeps them out of the sidebar and the help registry; the
  // disclosure is what covers a reader who arrives by direct link.
  // AGL-4049. The flag opens "Choose your starter" in Create site and the
  // starter search route behind it. The guide about it is ABOUT the feature,
  // so it takes the admonition, whole-file; it names prices only in words
  // ("a card with a price"), never an amount. Create a site covers every way
  // a site starts, so it discloses beside its own mention, tied to it by the
  // window.
  // AGL-4140. The flag shows YouTube's own thumbnail as the poster of a
  // YouTube film with none. The Video page covers every way the element
  // plays a film, so it discloses beside the one section about it.
  // The AI chat on a published site (AGL-4250): its own page, which opens
  // with the rolling-out admonition before the plan admonition.
  release_phone: [
    {
      path: 'docs/content-and-data/crm/phone.md',
      disclosure: 'admonition',
      checkNoPriceClaim: false,
      priceClaimNote:
        'The page states the Phone add-on price and what it includes, which hold for any workspace the add-on is sold to whether or not the flag is on for it yet.',
    },
  ],
  // AGL-4286. Both pages are aggregate billing pages, so the rollout is said
  // beside each mention. Neither states a price: the yearly price it charges
  // is the one already on the pricing page.
  release_yearly_paid_monthly: [
    {
      path: 'docs/workspace-and-billing/billing-and-plans/overview.md',
      disclosure: [/\*\*Yearly, paid monthly is rolling out\*\*,[\s\S]{0,40}may not have it yet\./],
      checkNoPriceClaim: false,
      priceClaimNote:
        'An aggregate billing page that prices the rest of the product. The section names the plans the option is on and states no price of its own.',
    },
    {
      path: 'docs/workspace-and-billing/billing-and-plans/downgrading-and-canceling.md',
      disclosure: [/\*\*Yearly, paid monthly is rolling out\*\*,[\s\S]{0,40}may not have it yet\./],
      checkNoPriceClaim: false,
      priceClaimNote:
        'An aggregate page about leaving any plan. The section says when a cancel takes effect and states no price.',
    },
  ],
  release_ai_site_chat: [
    {
      path: 'docs/ai/site-chat.md',
      disclosure: 'admonition',
      checkNoPriceClaim: false,
      priceClaimNote:
        'The page names the plans the chat is included on and the site-chat credit allotments, which hold whether or not the flag is on; it states no price.',
    },
  ],
  release_video_embed_posters: [
    {
      path: 'docs/building-sites/besigner/video.md',
      disclosure: [
        /### A YouTube video without a poster[\s\S]{0,80}\*\*YouTube thumbnails as posters are rolling out\*\*,[\s\S]{0,40}may not have them\s+yet\./,
      ],
      checkNoPriceClaim: true,
    },
  ],
  // AGL-4252. The Calendar and Event details elements, categories, repeats,
  // tickets, the feed and the new search sources. The calendar page is ABOUT
  // them, so it opens with the admonition; the add-on's own page mentions them
  // beside the qualification. Neither prices them: the add-on page does.
  release_events_calendar_v2: [
    {
      path: 'docs/content-and-data/events/calendar.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/content-and-data/events/overview.md',
      disclosure: [/\*\*The new events calendar is rolling out\*\*,[\s\S]{0,40}may\s+not have it yet/],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The add-on page prices the Event Calendar add-on itself, which is released; the new calendar adds no price of its own.',
    },
  ],
  release_site_starters: [
    {
      path: 'docs/building-sites/site-templates/site-starters.md',
      disclosure: 'admonition',
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/getting-started/create-a-site.md',
      disclosure: [/\*\*Choose your starter is rolling out\*\*,[\s\S]{0,40}may not have it yet\./],
      checkNoPriceClaim: true,
    },
    {
      // "Publish as a starter" (AGL-4049 phase 5), a section of the page on
      // saving and sharing templates, disclosed where it begins.
      path: 'docs/building-sites/site-templates/save-a-template.md',
      disclosure: [
        /## Publish as a starter[\s\S]{0,80}\*\*Publish as a starter is rolling out\*\*,[\s\S]{0,40}may not have it yet\./,
      ],
      checkNoPriceClaim: false,
      priceClaimNote:
        'The page opens with a `:::info Plan availability` admonition for the template gallery and sharing, which ship on their own plan gates. The starter section names no plan or price.',
    },
    // An AI starter fills the AI start's questions (AGL-4049 phase 4): a
    // section of each AI page, so each discloses beside its own mention.
    {
      path: 'docs/ai/start-with-ai.md',
      disclosure: [/\*\*AI starters are rolling out\*\*,[\s\S]{0,40}may not have them yet\./],
      checkNoPriceClaim: true,
    },
    {
      path: 'docs/ai/site-looks.md',
      disclosure: [/\*\*AI starters are rolling out\*\*,[\s\S]{0,40}may not have them yet\./],
      checkNoPriceClaim: true,
    },
  ],
}

/**
 * OFF flags with no customer-facing docs, and why. The escape hatch from the
 * "every OFF flag is declared" assertion — so it is deliberately narrow, and
 * the spec checks that the flag's LABEL really is absent from the published
 * tree outside `docs/staff-console/` (where naming every flag is the point).
 */
export const FLAGS_WITHOUT_DOCS: Partial<Record<ReleaseFlagKey, string>> = {
  // AGL-3520. The flag widens what a door already documented sends; it opens
  // no surface. The Privacy Policy and the subprocessor list were republished
  // with the whole-record wording on October 5, 2026 (legal v10), and the CRM
  // by AI page, the AI overview and the trust and compliance pages carry the
  // same wording: they describe what CRM assistance can send, which is the
  // disclosure the flag needs before it turns on. With it off a record sends
  // less than they say, never more, so there is no rollout to disclose.
  release_crm_assist_whole_record:
    'Widens what CRM assistance sends the model provider without opening any surface. The legal pages (v10, October 5, 2026) and the docs describe the whole record, which is what the flag can send; with it off a record sends less than they say, never more.',
}

/**
 * Where a published-ON verdict was read, and why it holds. Every field is
 * something a reviewer can check against the Firebase console, so none of
 * them is optional.
 */
export interface PublishedOnEvidence {
  /** The production Remote Config template version that publishes the flag. */
  readonly templateVersion: number
  /** When that version was published, as `YYYY-MM-DD`. */
  readonly publishedAt: string
  /**
   * The parameter value that version publishes, verbatim. The spec parses it
   * with the gate's own parser and requires it to turn the flag on for every
   * workspace on every plan: a percentage or a tier list is still a rollout,
   * and a page about a rollout still owes the reader its disclosure.
   */
  readonly publishedValue: string
  /** Why the in-repo default and the template seed stay OFF regardless. */
  readonly defaultStaysOff: string
  /** What had to be true before production could publish the flag ON. */
  readonly precondition: string
}

/**
 * Flags production publishes ON while their in-repo default stays OFF
 * (AGL-2784).
 *
 * `defaultEnabled` is only the fallback for an unreachable Remote Config, and
 * the template seeds the same value, so neither says whether a customer can
 * open the feature. Usually that gap never matters, because shipping a flag
 * means flipping its default. A flag whose default is kept OFF on purpose —
 * so that a code change can never be what releases it — ships by publishing
 * Remote Config instead, and without a declaration here the spec reads the
 * default and requires that flag's pages to say it is still rolling out.
 *
 * A key here counts as ON for disclosure: its pages must carry no rolling-out
 * disclosure, and none is required of them. Its FLAG_DOC_PAGES entry stays,
 * because that entry is what points the stale-marker half at those pages.
 * Only a registry key that is OFF by default belongs here; the spec refuses
 * any other.
 */
export const PUBLISHED_ON_IN_PRODUCTION: Partial<
  Record<ReleaseFlagKey, PublishedOnEvidence>
> = {
  // release_assist and release_ai_generative left this list on 2026-10-09,
  // when their defaults turned ON, so nothing here overrides an OFF default
  // for them any more.

  // AGL-4286. Published ON for every workspace on 2026-12-15, the day after
  // the Terms of Service that describe the commitment went live.
  release_yearly_paid_monthly: {
    templateVersion: 19,
    publishedAt: '2026-12-15',
    publishedValue:
      '{"enabled":true,"rolloutPercent":0,"note":"AGL-4286 on for everyone"}',
    defaultStaysOff:
      'Entering a 12-month commitment is a billing promise. The default stays OFF so an unreachable Remote Config can only hide the option, never offer it.',
    precondition:
      'Terms of Service 4.33, which describe a yearly plan paid monthly, were published (Legal v28).',
  },
}

/** Every flag whose in-repo default (and seeded Remote Config value) is OFF. */
export const OFF_BY_DEFAULT_FLAG_KEYS: readonly ReleaseFlagKey[] =
  RELEASE_FLAGS.filter((flag) => !flag.defaultEnabled).map((flag) => flag.key)
