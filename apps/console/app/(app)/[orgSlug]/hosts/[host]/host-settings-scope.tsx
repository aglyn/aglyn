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

'use client'

import {
  resolveSiteTheme,
  themeOverridePatch,
} from '@aglyn/aglyn/app-utils/site-theme'
import { overrideWriteValue } from '@aglyn/aglyn/app-utils/artifact-overrides'
import {
  BUSINESS_DETAILS_CLEARABLE_PATHS,
  BUSINESS_EMAIL_PATTERN,
  BUSINESS_NAME_MAX_LENGTH,
  BUSINESS_PHONE_MAX_LENGTH,
  SITE_SLOGAN_MAX_LENGTH,
  businessDetailsSeed,
  businessDetailsWrite,
} from '@aglyn/aglyn/app-utils/business-details'
import {
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
} from '@aglyn/aglyn/app-utils/screen-seo-fields'
import {
  SITE_SEO_SEPARATOR_MAX_LENGTH,
  SITE_SEO_TITLE_PATTERN_MAX_LENGTH,
} from '@aglyn/aglyn/app-utils/seo-listing-fields'
import * as Aglyn from '@aglyn/aglyn'
import type { HostTheme } from '@aglyn/shared-data-types'
import { TENANT_APEX } from '@aglyn/aglyn/app-utils/host-naming'
import { DEFAULT_TITLE_PATTERN } from '@aglyn/aglyn/app-utils/seo-title-variables'
import {
  AREA_SERVED_MAX,
  LOCAL_BUSINESS_TYPES,
  PAYMENT_ACCEPTED_MAX_LENGTH,
  PRICE_RANGE_MAX_LENGTH,
  invalidOpeningHoursLines,
} from '@aglyn/aglyn/app-utils/local-business'
import {
  SEARCH_ENGINE_VERIFICATION_LABELS,
  extractSearchEngineVerificationToken,
  searchEngineVerificationError,
} from '@aglyn/aglyn/app-utils/search-engine-verification'
import { useLoading } from '@aglyn/shared-ui-jsx'
import {
  FIELD_MAP_WEEKLY_HOURS,
  FieldComponentType,
  FieldValidatorType,
  FormRenderer,
  FormSchema,
  simpleComponentMapper,
} from '@aglyn/shared-ui-jsx-forms'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { useUser, writeGuardedBySeed } from '@aglyn/tenant-feature-instance'
import {
  isSeedChecking,
  seedCheckingText,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useHost } from '../../../../../hooks/use-host'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { InputAdornment } from '@mui/material'
import { deleteField } from 'firebase/firestore'
import { useRouter } from 'next/navigation'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import CardDisplayFormTemplate from '../../../../../components/card-display-form-template'
import {
  BusinessDetailsNote,
  FIELD_MAP_HOST_TOKEN_PREVIEW,
  FIELD_MAP_SOCIAL_LINKS,
  HOST_TOKEN_PREVIEW_FIELD,
  SOCIAL_LINKS_FIELD,
} from '../../../../../components/business-details-fields.component'
import {
  useHostId,
  useHostSubdomain,
} from '../../../../../components/host-id-provider'
import type { ThemeEditorProposedDraft } from '../../../../../components/theme-editor/theme-editor.component'
import { docsHelp } from '../../../../../constants/docs-links'
import { buildRoute, Route } from '../../../../../constants/route-links'
import useCurrentOrg from '../../../../../hooks/use-current-org'
import { useOrgSlug } from '../../../../../hooks/use-org-scope'
import useHostActivityLogger from '../../../../../hooks/use-host-activity-logger'

/**
 * Basic details, built around the zone this site would INHERIT (AGL-3252).
 *
 * A function rather than a constant because of one option: the time zone
 * field's empty choice names the workspace zone it falls back to, and a
 * schema that could not see the org could only offer "default" — which is the
 * word a reader has to leave the page to resolve.
 *
 * `inheritedTimeZone` is EMPTY while the org doc is still loading, and the
 * copy below drops the zone rather than guessing at it. The fallback answer
 * during that window is UTC, which is a claim about the reader's workspace
 * that nobody has checked — the AGL-1916 rule, applied to a placeholder.
 */
const buildBasicSchema = (inheritedTimeZone: string): FormSchema => ({
  id: 'hostDetails',
  title: 'Basic details',
  CardDisplayProps: {
    help: docsHelp('gettingStarted', {
      anchor: '#basic-details',
      excerpt:
        'The site name shown across the console, the subdomain it is served ' +
        'from, and the zone its published dates read in.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'displayName',
      label: 'Display name',
      type: 'text',
      help: docsHelp('gettingStarted', {
        anchor: '#display-name',
        excerpt:
          'What this site is called inside the console — the site switcher, ' +
          'breadcrumbs and notifications. Visitors can see it too: the ' +
          'loading screen shows it when the site has no logo, and it stands ' +
          'in for the business name until one is set on Setup → Business profile.',
      }),
      FormFieldGridProps: {
        size: {
          xs: 12,
          sm: 6,
        },
      },
      isRequired: true,
      validate: [
        {
          type: FieldValidatorType.REQUIRED,
          message: 'Please enter a display name',
        },
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: 30,
          message: 'Please enter shorter display name',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'subdomain',
      label: 'Subdomain',
      type: 'text',
      help: docsHelp('gettingStarted', {
        anchor: '#subdomain',
        excerpt:
          `Your site's address on ${TENANT_APEX} — you can also connect ` +
          'your own domain from the Custom Domain tab.',
      }),
      isRequired: true,
      validate: [
        {
          type: FieldValidatorType.REQUIRED,
          message: 'Please enter a subdomain',
        },
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: 15,
          message: 'Please enter shorter display name',
        },
      ],
    },
    {
      /*
        THE SITE'S ZONE (AGL-3252), overriding the workspace's.

        `isSearchable` because the list is every IANA name the runtime knows —
        four hundred or so — and a reader looking for Chicago should be able
        to type it rather than scroll to it.

        `clearable` is the way BACK to the workspace's zone, and it is the
        mapper's corner ✕ rather than an option in the list: an option whose
        value is `''` renders with an EMPTY label in the closed box
        (`getOptionLabel` returns '' for it), so the control would say nothing
        at all in exactly the state that needs explaining. The placeholder
        carries the inherited zone instead, where it is legible whether or not
        the list is open.
      */
      component: FieldComponentType.SELECT,
      name: 'timeZone',
      label: 'Time zone',
      isSearchable: true,
      clearable: true,
      placeholder: inheritedTimeZone
        ? `Same as the workspace — ${inheritedTimeZone}`
        : 'Same as the workspace',
      helperText:
        'The day a published post is dated on this site. Leave it unset and ' +
        (inheritedTimeZone
          ? `the workspace decides, which today means ${inheritedTimeZone}.`
          : 'the workspace decides.'),
      options: Aglyn.supportedTimeZones().map((zone) => ({
        value: zone,
        label: zone.replace(/_/g, ' '),
      })),
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
  ],
})

/**
 * Tracking (AGL-2486) — its own tab, and not part of SEO.
 *
 * Google Analytics and Google Tag Manager live here, together.
 *
 * A measurement id is not a search-engine setting: it is measurement, and it
 * shares nothing with titles and structured data except a form. Both fields
 * are `analytics.*` on the host document either way, and this tab saves
 * through the same handler, so the tab is presentation only.
 *
 * BOTH IDS ARE FORMAT-VALIDATED HERE, not merely hinted. They land inside an
 * inline script on the published site, so the tenant refuses anything that is
 * not the exact shape (`GA_MEASUREMENT_ID_PATTERN`,
 * `GTM_CONTAINER_ID_PATTERN`) — which without this would read as "I saved it
 * and nothing happened". The console rejects it at the field instead, with the
 * same two patterns rather than a second guess at them.
 */
/**
 * The tracking fields a site owner must be able to turn back OFF (AGL-1608).
 *
 * The form renderer drops an empty text input from its submitted values
 * entirely rather than reporting it as `''`, and the write is
 * `setDoc(..., { merge: true })` — so clearing a field submitted a payload
 * that simply did not mention it, merge left the stored value alone, and the
 * page said "Saved!". Every id here could be switched on and never off.
 *
 * That is not a cosmetic bug on this card. These ids load third-party tags
 * and set third-party cookies, and a control that cannot withdraw them leaves
 * the only way out of a tracker being a database edit.
 *
 * ⚠️ Scoped to the form that OWNS them. `handleBasicSave` serves the details
 * and SEO cards too, and those submit no analytics fields at all — treating
 * their absence as "cleared" would wipe every tracking id the moment somebody
 * saved a page title.
 */
const CLEARABLE_TRACKING_PATHS = [
  'analytics.gaMeasurementId',
  'analytics.gtmContainerId',
  'analytics.adTags.meta',
  'analytics.adTags.google-ads',
  'analytics.adTags.linkedin',
  'analytics.adTags.tiktok',
  'analytics.adTags.pinterest',
] as const

/**
 * The SEO fields that must be able to go back to EMPTY (AGL-3197).
 *
 * `seo.titlePattern` is the only one, and it needs this for the same reason
 * the tracking ids do: the renderer drops an empty input from the submitted
 * values, so clearing the box would save nothing and report "Saved!". Here the
 * cost is that a site which tried a pattern and wants the default back is
 * stuck with the pattern — empty means "the default", and a field that cannot
 * be emptied cannot say it.
 *
 * `seo.title`, `seo.description` and `seo.separator` are all REQUIRED, so
 * their empty case never reaches a save and they stay out of this list.
 */
const CLEARABLE_SEO_PATHS = ['seo.titlePattern'] as const

/**
 * The verification tokens (AGL-3399), which must come back OFF as well as on.
 *
 * Their own list, owned by their own card, for the reason
 * `CLEARABLE_TRACKING_PATHS` gives: the renderer drops a cleared input from
 * the submitted values, `merge` then leaves the stored token alone, and the
 * tag stays on every page of the site. A site that verified the wrong
 * property, or has moved it to another account, has to be able to take it
 * down from here.
 */
const CLEARABLE_VERIFICATION_PATHS = [
  'seo.verification.google',
  'seo.verification.bing',
] as const

/**
 * The ad seller files, which must come back OFF as well as on, for the
 * reason the verification tokens above give: a cleared field is dropped from
 * the submission, `merge` leaves the stored text alone, and the site goes on
 * naming a seller its owner has left.
 */
const CLEARABLE_ADS_TXT_PATHS = ['seo.appAdsTxt', 'seo.adsTxt'] as const

/**
 * The Basic details fields that must be able to go back to EMPTY (AGL-3252).
 *
 * `timeZone` is the only one, and empty is not "nothing" there — it is "same
 * as the workspace", the state a site is in until somebody overrides it. The
 * renderer drops a cleared field from its submitted values, so without this a
 * site could take a zone and never give it back: the ✕ would clear the box,
 * the save would report "Saved!", and the override would still be stored.
 *
 * `displayName` and `subdomain` are both REQUIRED and never reach a save
 * empty, so they stay out of this list.
 */
const CLEARABLE_HOST_PATHS = ['timeZone'] as const

const trackingSchema: FormSchema = {
  id: 'hostTracking',
  title: 'Tracking',
  CardDisplayProps: {
    /*
      The consent statement belongs to the CARD, not to a field — it is true
      of both ids and of anything either of them loads. As a `subheader`
      rather than a `plain-text` field because `simpleComponentMapper` has no
      such component; a schema is not the place to discover that.
    */
    subheader:
      'These load only where a visitor’s consent state allows them — the ' +
      'posture is the Cookie consent card below. In the UK, EU and EEA, and ' +
      'anywhere the region cannot be determined, nothing loads until the ' +
      'visitor accepts. Elsewhere they load from the first visit and the ' +
      'visitor can turn them off at any time.',
    help: docsHelp('analytics', { anchor: '#tracking-card' }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.gaMeasurementId',
      label: 'Google Analytics measurement ID',
      helperText:
        'Optional — e.g. G-XXXXXXXXXX; injects gtag on your site. In the ' +
        'UK, EU and EEA, and anywhere the region cannot be determined, it ' +
        'waits for the visitor to accept; elsewhere it runs from the first ' +
        'visit and the visitor can turn it off at any time.',
      help: docsHelp('analytics', { anchor: '#ga-measurement-id' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          // `.source`, not the RegExp: the form stack's pattern validator
          // takes the expression as a STRING and silently validates nothing
          // when handed the object.
          pattern: Aglyn.GA_MEASUREMENT_ID_PATTERN.source,
          message: 'Looks like G-XXXXXXXXXX — that is the shape GA uses',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.gtmContainerId',
      label: 'Google Tag Manager container ID',
      /*
       * The warning about double counting is in the helper text, not in a
       * doc somebody reads afterwards.
       *
       * The fields above load Google Analytics and Google Ads directly, and a
       * container carrying its own GA4 or Ads tag loads a SECOND copy of the
       * same measurement — every pageview counted twice, every conversion
       * counted twice, and bidding trained on the doubled figure. Nothing in
       * the page can detect it: the container's contents live in Tag Manager,
       * not here, so the only place this can be said is beside the field that
       * turns the container on.
       */
      helperText:
        'Optional — e.g. GTM-XXXXXXX. A container is a LOADER: whatever ' +
        'tags it carries load with it, on the same terms as the fields ' +
        'beside it — waiting for an accept in the UK, EU and EEA, running ' +
        'from the first visit elsewhere — and advertising tags stay denied ' +
        'until that visitor allows advertising. ' +
        'Do not put an Analytics or Google Ads tag in the container if you ' +
        'have filled in the fields above — that loads the same measurement ' +
        'twice and counts every visit and conversion twice.',
      help: docsHelp('analytics', { anchor: '#gtm-container' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          pattern: Aglyn.GTM_CONTAINER_ID_PATTERN.source,
          message: 'Looks like GTM-XXXXXXX — that is the shape GTM uses',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      /*
       * The advertising id, which had no control at all (AGL-1152).
       *
       * A site could reach advertising only THROUGH an analytics tool: the two
       * fields above are the whole of this card, and the pixel id they do not
       * carry is what the loader actually mounts on. So an operator who wanted
       * ads and no analytics had no route, and one who wanted a Meta pixel had
       * none at any price — the field existed on the document and nowhere in
       * the product.
       *
       * It also decides the site's CONTENT SECURITY POLICY. `runsMeasurement`
       * is what concatenates the advertising origins into `img-src`, and it
       * reads this field: a pixel configured here is a pixel the policy then
       * permits, and one configured nowhere is a beacon the browser refuses.
       */
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.adTags.meta',
      label: 'Meta pixel ID',
      helperText:
        'Optional — the numeric ID from Meta Events Manager. Advertising is ' +
        'a separate choice from analytics: in the UK, EU and EEA it waits ' +
        'for an accept; elsewhere it runs from the first visit. Withdrawing ' +
        'removes the tag and clears its cookies.',
      help: docsHelp('analytics', { anchor: '#meta-pixel' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          // The SAME expression the loader tests before it will mount
          // anything, so a saved id is one that will actually load.
          pattern: Aglyn.META_PIXEL_ID_PATTERN.source,
          message: 'A Meta pixel ID is 8–20 digits',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      /*
       * Google Ads WITHOUT Analytics or Tag Manager (AGL-1152).
       *
       * This vendor used to be sweep-only — its cookies could be cleared and
       * nothing could be mounted — so the only way to run Google Ads was to
       * adopt one of the two products above. `gtag.js` with an `AW-` id is
       * Google's own install for Ads on its own.
       *
       * A separate field from the measurement ID, because they are separate
       * products with separate ids: one field accepting either would load an
       * analytics id into an ads tag and report nothing.
       */
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.adTags.google-ads',
      label: 'Google Ads conversion ID',
      helperText:
        'Optional — e.g. AW-123456789, from Google Ads. Runs without ' +
        'Analytics or Tag Manager. Consent works the same way as the pixel ' +
        'above.',
      help: docsHelp('analytics', { anchor: '#google-ads-tag' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          pattern: Aglyn.GOOGLE_ADS_ID_PATTERN.source,
          message: 'Looks like AW-123456789 — that is the shape Ads uses',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.adTags.linkedin',
      label: 'LinkedIn partner ID',
      helperText:
        'Optional — the numeric partner ID from LinkedIn Campaign Manager. ' +
        'Consent works the same way. LinkedIn also sets cookies on its own ' +
        'domain, which only LinkedIn can clear.',
      help: docsHelp('analytics', { anchor: '#linkedin-insight-tag' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          pattern: Aglyn.LINKEDIN_PARTNER_ID_PATTERN.source,
          message: 'A LinkedIn partner ID is 4–10 digits',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      /*
       * TikTok and Pinterest (AGL-3694), the site owner's own, on the same
       * terms as the pixel above: a separate advertising choice, removed and
       * swept on withdrawal, and — with an access token on the Ad
       * conversions card — paired with the same events sent from the server.
       */
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.adTags.tiktok',
      label: 'TikTok pixel ID',
      helperText:
        'Optional — the pixel code from TikTok Ads Manager → Events, like ' +
        'C4ABCDEFGH1234567890. Consent works the same way as the pixel above.',
      help: docsHelp('adTracking', { anchor: '#tiktok-pixel' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          pattern: Aglyn.TIKTOK_PIXEL_ID_PATTERN.source,
          message: 'A TikTok pixel ID is 16–24 capital letters and digits',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'analytics.adTags.pinterest',
      label: 'Pinterest tag ID',
      helperText:
        'Optional — the numeric tag ID from Pinterest Ads → Conversions. ' +
        'Consent works the same way as the pixel above.',
      help: docsHelp('adTracking', { anchor: '#pinterest-tag' }),
      type: 'text',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          pattern: Aglyn.PINTEREST_TAG_ID_PATTERN.source,
          message: 'A Pinterest tag ID is 10–16 digits',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
  ],
}

const seoSchema: FormSchema = {
  id: 'hostSeo',
  title: 'SEO',
  CardDisplayProps: {
    help: docsHelp('seo', {
      anchor: '#site-wide-defaults',
      excerpt:
        'Site-wide defaults for titles, descriptions, and structured ' +
        'data — pages can override them in their own SEO editor.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.title',
      label: 'Title',
      type: 'text',
      helperText:
        'Fallback for pages with no SEO title of their own — a page ' +
        'that sets one publishes it verbatim',
      help: docsHelp('seo', {
        anchor: '#how-a-page-title-is-built',
        excerpt:
          'Default title emitted in the page head and browser tab — ' +
          'pages without their own SEO title fall back to it.',
      }),
      isRequired: true,
      resolveProps: (_, { input: { value } }) => {
        const len = value?.length || 0
        const over = len > SEO_TITLE_MAX_LENGTH
        return {
          InputProps: {
            endAdornment: (
              <InputAdornment
                position="end"
                sx={{ color: over ? 'error.light' : undefined }}
              >
                {len}/{SEO_TITLE_MAX_LENGTH}
              </InputAdornment>
            ),
          },
        }
      },
      validate: [
        {
          type: FieldValidatorType.REQUIRED,
          message: 'Please enter a title',
        },
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: SEO_TITLE_MAX_LENGTH,
          message: 'Please enter a shorter title',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.description',
      label: 'Description',
      type: 'text',
      help: docsHelp('seo', {
        anchor: '#site-description',
        excerpt:
          'Default meta description shown under your site in search ' +
          'results when a page sets none of its own.',
      }),
      isRequired: true,
      multiline: true,
      rows: 2,
      resolveProps: (_, { input: { value } }) => {
        const len = value?.length || 0
        const over = len > SEO_DESCRIPTION_MAX_LENGTH
        return {
          InputProps: {
            endAdornment: (
              <InputAdornment
                position="end"
                sx={{ color: over ? 'error.light' : undefined }}
              >
                {len}/{SEO_DESCRIPTION_MAX_LENGTH}
              </InputAdornment>
            ),
          },
        }
      },
      validate: [
        {
          type: FieldValidatorType.REQUIRED,
          message: 'Please enter a description',
        },
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: SEO_DESCRIPTION_MAX_LENGTH,
          message: 'Please enter a shorter description',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.separator',
      label: 'Separator',
      type: 'text',
      helperText:
        'Joins a page’s NAME to the site title above, for pages with ' +
        'no SEO title, e.g. "|" or "·"',
      help: docsHelp('seo', {
        anchor: '#title-separator',
        excerpt:
          'Character placed between a page’s name and the site title ' +
          'when the page sets no SEO title of its own, e.g. "|" or "·".',
      }),
      isRequired: true,
      validate: [
        {
          type: FieldValidatorType.REQUIRED,
          message: 'Please enter a title separator',
        },
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: SITE_SEO_SEPARATOR_MAX_LENGTH,
          message: 'Please enter a shorter title separator',
        },
      ],
    },
    /*
      HOW A TITLE IS BUILT, as a pattern rather than as code (AGL-3197).

      The two fields above are the PIECES; this is the sentence they go into,
      and until now that sentence lived in `resolveSeoTitle` where a site could
      change nothing about it but the separator. A site whose brand reads
      better in front — "Aglyn — Pricing" — or that wants no site name in the
      composition at all had no way to say so.

      Left empty it means the default, which is the composition the code
      performed before this field existed. `seo-title-variables.spec` pins the
      two against each other, so no site's untitled pages change their title
      because this shipped.
    */
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.titlePattern',
      label: 'Title pattern',
      type: 'text',
      placeholder: DEFAULT_TITLE_PATTERN,
      helperText:
        'How a page with no SEO title of its own is titled. Leave empty ' +
        `for ${DEFAULT_TITLE_PATTERN}.`,
      help: docsHelp('seo', {
        anchor: '#title-pattern',
        excerpt:
          'The pattern a page with no SEO title of its own is titled ' +
          'with — page name, separator and site name, in whatever order ' +
          'the site wants them.',
      }),
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: SITE_SEO_TITLE_PATTERN_MAX_LENGTH,
          message: 'Please enter a shorter title pattern',
        },
      ],
    },
    /*
      NO raw favicon box here (AGL-2486). `seo.favicon` is edited by the
      Favicon card further down this tab and by nothing else. A text field for
      it would be a second editor for one value, and it could only show what
      the field literally holds — a `media:org:…` reference, which nobody can
      read or type.

      The card carries the URL box too, so an externally hosted icon is still
      reachable.
    */
  ],
}

/**
 * ENTITY — the publisher, on a card of its own (AGL-3258).
 *
 * It was a `SUB_FORM` inside the SEO card, under an `h5` heading, and nothing
 * else in the console groups fields that way: a settings section stacks
 * CARDS, each with its own header, its own help tip and its own Update. This
 * very section already did that for the indexing switch and the four media
 * controls; the form was the odd one out.
 *
 * AGL-3253 tried to fix the same complaint by giving the sub-form headings a
 * size and a rhythm of their own, which made the card look LESS like the rest
 * of the product rather than more. The heading was never the problem — the
 * container was.
 *
 * The sub-form's `help` becomes the card's, so the same words are a tip in
 * the same place, and the save is `handleBasicSave` like every other card
 * here: what a form submits is what gets merged, so a card that carries only
 * the entity fields writes only them.
 */
const seoEntitySchema: FormSchema = {
  id: 'hostSeoEntity',
  title: 'Entity',
  CardDisplayProps: {
    /*
      The name, phone, email and address left this card for Setup →
      Business (AGL-4136), where a site's business details are entered once
      and every reader takes them from. The structured data still publishes
      them, from there.
    */
    subheader:
      'Your business name, phone, email and address are published here ' +
      'from Setup → Business profile.',
    help: docsHelp('seo', {
      anchor: '#entity-card',
      excerpt:
        'Who publishes this site — emitted as JSON-LD structured data ' +
        'so search engines show rich results.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.SELECT,
      name: 'seo.entity.type',
      label: 'Type',
      help: docsHelp('seo', {
        anchor: '#entity-type',
        excerpt:
          'Whether this site is published by a company or by a person. ' +
          'The two carry different structured-data fields, so the ' +
          'choice changes what is emitted, not just the label.',
      }),
      options: [
        {
          value: `${Aglyn.HostEntityType.ORGANIZATION}`,
          label: 'Organization',
        },
        { value: `${Aglyn.HostEntityType.PERSON}`, label: 'Person' },
      ],
    },
    /*
      Same as the favicon above (AGL-2486). This was a URL box whose own
      helper text told the reader to go and use a different card — two
      controls for `seo.entity.logo`, and the one in front of them had no
      picker. The Entity logo card is the editor, and it takes a URL too,
      so nothing an author could do here is gone.
    */
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.description',
      label: 'Description',
      multiline: true,
      rows: 2,
      helperText:
        'What the publisher IS, in a sentence — not what this page is ' +
        'about. Falls back to the site description above',
      help: docsHelp('seo', {
        anchor: '#entity-description',
        excerpt:
          'One sentence describing the organization or person behind ' +
          'the site — published as the entity’s `description` so AI ' +
          'assistants can say who you are.',
      }),
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: 300,
          message: 'Please enter a shorter description',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.url',
      label: 'Website',
      type: 'url',
      helperText:
        'Only when the publisher’s main address is somewhere else — ' +
        'leave blank and this site’s own address is used',
      help: docsHelp('seo', {
        anchor: '#entity-website',
        excerpt:
          'The publisher’s canonical address, for a brand site whose ' +
          'company lives at a different domain.',
      }),
    },
    {
      /*
        What the published `contactPoint` is for (AGL-2716). The email and
        phone it carries are entered on Setup → Business profile (AGL-4136), the
        one place a site's contact details are typed; this card only says
        what that contact answers.
      */
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.contactType',
      label: 'Contact is for',
      helperText:
        'What your email and phone answer — e.g. customer support, sales, ' +
        'press. Defaults to customer support',
      help: docsHelp('seo', {
        anchor: '#entity-contact',
        excerpt:
          'What the contact published in your structured data answers. ' +
          'The email and phone themselves are on Setup → Business profile.',
      }),
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
  ],
}

/**
 * LOCAL BUSINESS — the entity as a business with a place and hours (AGL-3383).
 *
 * A card of its own rather than more rows on Entity, because most sites are
 * not local businesses and the four fields below mean nothing to them. The
 * Business type is the switch: until one is picked the card is that one
 * Select, and the rest appear under it through the form's own `condition`.
 *
 * Still `seo.entity.*`, like Entity above it — the structured data is one
 * node either way, and Firestore deep-merges the map, so saving here leaves
 * Entity's fields alone. A hidden field keeps its stored value; clearing the
 * business type stops it publishing without deleting what was typed.
 */
const LOCAL_BUSINESS_CHOSEN = {
  when: 'seo.entity.businessType',
  isNotEmpty: true,
}

const seoLocalBusinessSchema: FormSchema = {
  id: 'hostSeoLocalBusiness',
  title: 'Local business',
  CardDisplayProps: {
    help: docsHelp('seo', {
      anchor: '#local-businesses',
      excerpt:
        'For a business customers visit, or one that comes to them — ' +
        'published as its LocalBusiness type with the areas it serves, its ' +
        'hours, price range and the payment it takes.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.SELECT,
      name: 'seo.entity.businessType',
      label: 'Business type',
      helperText:
        'Pick the closest fit, or Local business when nothing narrower ' +
        'does. Has no effect while the entity type is Person',
      defaultOption: { children: 'Not a local business' },
      options: LOCAL_BUSINESS_TYPES.map(({ value, label }) => ({
        value,
        label,
      })),
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.areaServed',
      label: 'Areas served',
      multiline: true,
      rows: 3,
      helperText:
        `One city or area per line, up to ${AREA_SERVED_MAX}. Where you ` +
        'work, not only where you are — no street address needed',
      condition: LOCAL_BUSINESS_CHOSEN,
      /*
        Stored as an ARRAY, one entry per line, typed as text. Lines are kept
        as typed — blank and untrimmed — so the box round-trips while someone
        is mid-line; the serializer trims, drops blanks and de-duplicates.
      */
      FieldProps: {
        format: (value: unknown) =>
          Array.isArray(value) ? value.join('\n') : (value ?? ''),
        parse: (value: string) => (value ? value.split('\n') : []),
      },
    },
    {
      component: FieldComponentType.WEEKLY_HOURS,
      name: 'seo.entity.openingHours',
      label: 'Hours',
      helperText:
        'Switch on each day you are open, then pick the times. Add hours ' +
        'for a split day, such as a lunch break',
      condition: LOCAL_BUSINESS_CHOSEN,
      validate: [
        (value: unknown) => {
          const lines = invalidOpeningHoursLines(value)
          if (!lines.length) return undefined
          return lines.length === 1
            ? `Saved hours line ${lines[0]} can’t be read; set the days again above`
            : `Saved hours lines ${lines.join(', ')} can’t be read; set the days again above`
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.priceRange',
      label: 'Price range',
      helperText: 'e.g. $$ or $150–$400',
      condition: LOCAL_BUSINESS_CHOSEN,
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: PRICE_RANGE_MAX_LENGTH,
          message: 'Please enter a shorter price range',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.paymentAccepted',
      label: 'Payment accepted',
      helperText: 'e.g. Cash, credit card, Zelle',
      condition: LOCAL_BUSINESS_CHOSEN,
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: PAYMENT_ACCEPTED_MAX_LENGTH,
          message: 'Please enter a shorter list',
        },
      ],
    },
  ],
}

/**
 * AI AGENTS (AGL-2716) — what `/llms.txt` publishes above its derived link
 * lists, on its own card (AGL-3258).
 *
 * Separate from Entity because it is about the SITE's usefulness rather than
 * about who publishes it, and because the two are written by different people
 * at different times — the argument that made it its own sub-form, which a
 * card states more plainly than a heading did.
 *
 * Both fields are OPTIONAL and the file is useful without them: `buildLlmsTxt`
 * derives a when-to-use section from what the site demonstrably publishes —
 * its collections, their entry counts, its search and its OpenAPI document —
 * so a site whose author writes nothing here still ships checkable guidance.
 * These are for the things that cannot be derived.
 */
const seoAgentSchema: FormSchema = {
  id: 'hostSeoAgent',
  title: 'AI agents',
  CardDisplayProps: {
    help: docsHelp('seo', {
      anchor: '#ai-agents-card',
      excerpt:
        'What AI agents are told about your site in /llms.txt — when to ' +
        'reach for you, and how to call you.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.agent.whenToUse',
      label: 'When to use this site',
      multiline: true,
      rows: 3,
      helperText:
        'The questions this site is the best source for. Be specific — ' +
        'marketing copy does not read as guidance, and an agent ' +
        'discounts a claim it cannot check',
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: 1000,
          message: 'Please write something shorter',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.agent.howToUse',
      label: 'How an agent should call you',
      multiline: true,
      rows: 3,
      helperText:
        'Anything an agent should know before it fetches — which pages ' +
        'answer what, how often you update, what not to rely on',
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: 1000,
          message: 'Please write something shorter',
        },
      ],
    },
  ],
}

/**
 * SEARCH ENGINE VERIFICATION (AGL-3399) — the HTML-tag method Google Search
 * Console and Bing Webmaster Tools offer, and the only one a site on a
 * platform subdomain can use: it has no DNS of its own and cannot put a file
 * at the origin root.
 *
 * Each field takes either the bare code or the whole `<meta … />` tag the
 * tool hands out, because the tag is what people copy. Only the code is
 * stored — `verificationFields` below reduces a pasted tag before the save —
 * and the validator is the same one the tenant re-checks with before it
 * emits, so a value this card accepts is a value the published head carries.
 */
const seoVerificationSchema: FormSchema = {
  id: 'hostSeoVerification',
  title: 'Search engine verification',
  CardDisplayProps: {
    help: docsHelp('seo', {
      anchor: '#verify-your-site-with-google-search-console',
      excerpt:
        'Prove to Google Search Console and Bing Webmaster Tools that this ' +
        'site is yours, with the HTML tag each one gives you.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.verification.google',
      label: SEARCH_ENGINE_VERIFICATION_LABELS.google,
      type: 'text',
      helperText:
        'Search Console → Add property → URL prefix → HTML tag. Paste the ' +
        'tag or just its code',
      validate: [
        (value: unknown) => searchEngineVerificationError('google', value),
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.verification.bing',
      label: SEARCH_ENGINE_VERIFICATION_LABELS.bing,
      type: 'text',
      helperText:
        'Bing Webmaster Tools → Add site → HTML Meta Tag. Paste the tag or ' +
        'just its code',
      validate: [
        (value: unknown) => searchEngineVerificationError('bing', value),
      ],
    },
  ],
}

/**
 * AD SELLERS — the site's `/app-ads.txt` and `/ads.txt`, the IAB files an ad
 * network fetches from the site root to check who may sell a publisher's
 * inventory (`libs/aglyn/.../ads-txt.ts`).
 *
 * `app-ads.txt` is the one a mobile app needs: AdMob and its peers fetch it
 * from the developer website the app's store listing names, and limit
 * serving until it is there. A site on Aglyn cannot put a file at its root
 * any other way, which is why this card exists.
 *
 * The text is stored as pasted and served as pasted, with only the edges
 * tidied. The lines are a contract with the ad network's crawler, and a
 * console that rewrote them would be guessing at a format it does not own.
 * Beside verification, because both are proof of the site to somebody else.
 */
const seoAdsTxtSchema: FormSchema = {
  id: 'hostSeoAdsTxt',
  title: 'Ad sellers',
  CardDisplayProps: {
    help: docsHelp('seo', {
      anchor: '#ad-sellers',
      excerpt:
        'Publish app-ads.txt and ads.txt at your site’s root, with the ' +
        'lines your ad network gives you.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.appAdsTxt',
      label: 'app-ads.txt',
      multiline: true,
      rows: 4,
      helperText:
        'For a mobile app that shows ads. Paste the lines your ad network ' +
        'gives you, such as AdMob’s, one per line. Published at ' +
        '/app-ads.txt on this site; leave empty for none',
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: Aglyn.ADS_TXT_MAX_LENGTH,
          message: 'Please paste a shorter file',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.adsTxt',
      label: 'ads.txt',
      multiline: true,
      rows: 4,
      helperText:
        'For ads shown on this website. Published at /ads.txt on this ' +
        'site; leave empty for none',
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: Aglyn.ADS_TXT_MAX_LENGTH,
          message: 'Please paste a shorter file',
        },
      ],
    },
  ],
}

/**
 * The verification card's submission with each pasted tag reduced to its
 * code (AGL-3399). A new object: the renderer's values are not ours to edit.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const verificationFields = (fields: any) => {
  const verification = fields?.seo?.verification
  if (!verification || typeof verification !== 'object') return fields
  const reduced: Record<string, unknown> = { ...verification }
  for (const engine of ['google', 'bing'] as const) {
    if (typeof reduced[engine] === 'string') {
      reduced[engine] = extractSearchEngineVerificationToken(reduced[engine])
    }
  }
  return { ...fields, seo: { ...fields.seo, verification: reduced } }
}


/**
 * BUSINESS DETAILS — where a site's business facts are entered (AGL-4136).
 *
 * The business name, slogan, phone, email, postal address and social links
 * are typed here and nowhere else. Before this card the same facts had up to
 * three editors each — SEO → Entity, SEO → Address, and a Business details
 * card on Basic details with its own one-block address and support email —
 * and each reader picked one, so a site could publish one phone in its
 * structured data and another in its footer.
 *
 * The storage did not move (`business-details.ts` has the table): each fact
 * keeps the path it already had, the canonical one is what this card edits,
 * and the save mirrors the email and the formatted address into the older
 * `business` copies the native apps still read. A form like every other
 * card here, so the AI SEO audit's proposals for the name, email and phone
 * still route themselves to the card that owns them (`fieldOwner`).
 *
 * The business type, hours and areas served stay on SEO → Local business,
 * which the card's subheader says and links to.
 */
const ADDRESS_PART_NAMES = [
  'streetAddress',
  'addressLocality',
  'addressRegion',
  'postalCode',
  'addressCountry',
] as const

/** The form's values as `resolveProps` reads them: the seeded host document plus edits. */
const formValues = (formOptions: any): any => formOptions?.getState?.()?.values ?? {}

const businessDetailsSchema: FormSchema = {
  id: 'hostBusinessDetails',
  title: 'Business details',
  CardDisplayProps: {
    subheader: <BusinessDetailsNote />,
    help: docsHelp('gettingStarted', {
      anchor: '#business-details',
      excerpt:
        'Your business name, slogan, phone, email, address and social ' +
        'links, entered once. Pages, emails, documents and search listings ' +
        'all read them from here.',
    }),
  },
  fields: [
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.name',
      label: 'Business name',
      type: 'text',
      helperText:
        'As customers know it. Leave it empty to use the site’s name',
      // Empty means "the site's name" (`displayName`), so the box says
      // which name that is rather than leaving the reader to guess.
      resolveProps: (_props: unknown, _field: unknown, formOptions: any) => {
        const siteName = String(formValues(formOptions)?.displayName ?? '').trim()
        return siteName
          ? {
              placeholder: siteName,
              helperText: `As customers know it. Leave it empty to use the site’s name, ${siteName}`,
            }
          : {}
      },
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: BUSINESS_NAME_MAX_LENGTH,
          message: 'Please enter a shorter business name',
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.slogan',
      label: 'Slogan',
      type: 'text',
      helperText:
        'A short line about your business, shown wherever a page uses it',
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: SITE_SLOGAN_MAX_LENGTH,
          message: `Please keep the slogan to ${SITE_SLOGAN_MAX_LENGTH} characters`,
        },
      ],
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.telephone',
      label: 'Phone',
      type: 'tel',
      helperText:
        'As customers should dial it, e.g. +1 512-555-0100. A Call button ' +
        'links it with the Phone link variable',
      validate: [
        {
          type: FieldValidatorType.MAX_LENGTH,
          threshold: BUSINESS_PHONE_MAX_LENGTH,
          message: 'Please enter a shorter phone number',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.email',
      label: 'Email',
      type: 'email',
      helperText: 'Where customers write to you',
      validate: [
        {
          type: FieldValidatorType.PATTERN,
          pattern: BUSINESS_EMAIL_PATTERN,
          message: 'Please enter an email address, like you@example.com',
        },
      ],
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.address.streetAddress',
      label: 'Street',
      // A site whose address so far lives only in the older one-block copy
      // shows it where the new one goes: the parts are empty, and an empty
      // Street over an address the site still prints would read as lost.
      // The save leaves that block alone until the parts are filled in.
      resolveProps: (_props: unknown, _field: unknown, formOptions: any) => {
        const values = formValues(formOptions)
        const parts = values?.seo?.entity?.address ?? {}
        const block = String(values?.business?.address ?? '').trim()
        const hasParts = ADDRESS_PART_NAMES.some((name) =>
          String(parts?.[name] ?? '').trim(),
        )
        return block && !hasParts
          ? {
              helperText: `Your site shows “${block.replace(/\s*\n\s*/g, ', ')}” now. Enter the address here to replace it`,
            }
          : {}
      },
      FormFieldGridProps: { size: { xs: 12 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.address.addressLocality',
      label: 'City',
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.address.addressRegion',
      label: 'State or region',
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.address.postalCode',
      label: 'Postal code',
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: FieldComponentType.TEXT_FIELD,
      name: 'seo.entity.address.addressCountry',
      label: 'Country',
      helperText: 'A country name, or its two-letter code',
      FormFieldGridProps: { size: { xs: 12, sm: 6 } },
    },
    {
      component: SOCIAL_LINKS_FIELD,
      name: 'business.socialLinks',
      label: 'Social links',
    },
    {
      // A reference, not a value: it never registers with the form, so it
      // submits nothing.
      component: HOST_TOKEN_PREVIEW_FIELD,
      name: 'businessDetailsTokens',
      label: 'What your pages can use',
    },
  ],
}


/**
 * Every form this hub renders through `HostSettingsForm`, in one list so the
 * field-owner map below and the mapper check in
 * `specs/host-settings-component-mapper.spec.ts` walk the same schemas.
 */
export const HOST_SETTINGS_SCHEMAS: readonly FormSchema[] = [
  buildBasicSchema(''),
  businessDetailsSchema,
  seoSchema,
  seoEntitySchema,
  seoLocalBusinessSchema,
  seoAgentSchema,
  seoVerificationSchema,
  seoAdsTxtSchema,
  trackingSchema,
]

/**
 * The field types those forms may name: the simple set plus the weekly hours
 * picker the Local business card's Hours field uses, and the Business details
 * card's social links editor and variable list (AGL-4136).
 *
 * A type a schema names and this map lacks is not a missing field; the
 * renderer refuses the WHOLE card with "invalid form schema", which is how
 * Setup → SEO lost its Local business card when Hours became a picker.
 */
export const hostSettingsComponentMapper = {
  ...simpleComponentMapper,
  [FieldComponentType.WEEKLY_HOURS]: FIELD_MAP_WEEKLY_HOURS,
  [SOCIAL_LINKS_FIELD]: FIELD_MAP_SOCIAL_LINKS,
  [HOST_TOKEN_PREVIEW_FIELD]: FIELD_MAP_HOST_TOKEN_PREVIEW,
}

/**
 * Which form owns each field name (AGL-3258).
 *
 * A plugin zone proposes values by FIELD NAME — `seo.entity.name`,
 * `seo.agent.whenToUse` — and those fields used to live in one form, so a
 * proposal could name its target form and be right by construction. They are
 * several cards now, and the SEO zone's own proposal spans three of them: the
 * name, email and phone it proposes belong to Business details on Setup →
 * Business (AGL-4136), whose draft survives the move between sections.
 *
 * Derived from the schemas rather than written down, so a field moved between
 * cards routes itself and a field added to one is proposable the day it
 * exists. Built ONCE at module scope: the field names are the same whatever
 * the org's zone is, so `buildBasicSchema` is walked with an empty one — it
 * decides copy, never names.
 *
 * Recursive, because `SUB_FORM` groups carry their own `fields`. None is left
 * on these schemas today; the walk costs nothing and means the map does not
 * quietly go blind the next time somebody nests one.
 */
const fieldOwner = (() => {
  const owner = new Map<string, string>()
  const walk = (schemaId: string, fields: readonly unknown[]) => {
    for (const field of fields) {
      const entry = field as { name?: string; fields?: readonly unknown[] }
      // A sub-form has a `name` of its own and holds no value; its CHILDREN
      // are the proposable fields, so it must not claim its own name.
      if (entry?.fields) walk(schemaId, entry.fields)
      else if (entry?.name) owner.set(entry.name, schemaId)
    }
  }
  for (const schema of HOST_SETTINGS_SCHEMAS) {
    walk(schema.id as string, schema.fields as readonly unknown[])
  }
  return owner
})()

/**
 * Everything a settings section needs but must not own (AGL-2501).
 *
 * Sections are separate routes, so anything two of them share has to live in
 * the layout that survives navigation between them. Three things do, and each
 * would break in its own way if a section held it instead:
 *
 * - the HOST DOCUMENT, one subscription feeding every form in the hub. A copy
 *   per section would open a second listener and re-seed the forms on every
 *   rail click.
 * - the SAVE HANDLERS, which carry the unconfirmed-seed guard (AGL-1358). A
 *   section rewriting the site's details from its own copy of that logic is
 *   how the guard comes to be applied on four routes and not the fifth.
 * - the DRAFTS, which is the whole point: the ref lives above the route so a
 *   half-typed edit survives moving between sections, exactly as it survives
 *   changing tab. Sections as routes UNMOUNT the previous page, so without
 *   this the conversion would have reintroduced the defect it followed.
 */
export interface HostSettingsScope {
  hostId: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
  /** A host snapshot has arrived at least once, from cache or server. */
  hostHasEmitted: boolean
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  resolvedTheme: any
  themeSaving: boolean
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleThemeSave: (theme: any) => void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleWriteOverride: any
  /**
   * A theme handed to the editor from the Theme section's plugin zone
   * (AGL-2938). Held here, above the route like the form drafts, so it is
   * still the editor's draft after a move to another section and back. It is
   * never written from here: the editor shows it unsaved, and its Save sends
   * it through `handleThemeSave` like any other edit.
   */
  themeDraft: ThemeEditorProposedDraft | null
  /** Hands the editor a draft under `key`; a new key replaces the last one. */
  proposeThemeDraft: (theme: HostTheme, key: string) => void
  /** Forgets the handed-in draft once the editor has saved or discarded it. */
  settleThemeDraft: () => void
  forms: Array<{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    schema: any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    initialValues: any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onSubmit: (fields: any) => void
  }>
  draftsRef: MutableRefObject<Record<string, Record<string, unknown>>>
  /**
   * Puts `values` in a form as unsaved edits (AGL-2910), keyed by the form's
   * field names — what a plugin zone proposes. They land in the form's
   * draft, the same place typing lands, and the form re-applies its draft
   * as edits: the card reads as changed and its Update is the write.
   */
  proposeFormDraft: (values: Record<string, string>) => void
  /** Moves each time a proposal lands, so the form picks its draft up again. */
  formDraftRevision: number
  /**
   * The host document is not confirmed by the server yet (AGL-4047): each
   * form's Update is held with this sentence beside it, and undefined once
   * the server has answered. See `HostSettingsForm`.
   */
  formsCheckingText: string | undefined
  /**
   * The same hold for the theme editor's Save and the "What you have changed"
   * Resets (AGL-4047), which write `themeOverride` computed off the same host
   * document. Undefined once the server has answered.
   */
  themeCheckingText: string | undefined
  themeOverridesCheckingText: string | undefined
}

const HostSettingsScopeContext = createContext<HostSettingsScope | null>(null)

export function useHostSettingsScope(): HostSettingsScope {
  const scope = useContext(HostSettingsScopeContext)
  if (!scope) {
    throw new Error(
      'useHostSettingsScope must be used inside a settings sections layout',
    )
  }
  return scope
}

/**
 * One host settings form, by schema id.
 *
 * A component rather than three copies of the same `FormRenderer` call: the
 * template choice, the draft wiring and the mapper are one contract with the
 * form stack, and three sections rendering their own version of it is three
 * places for the draft recording to be forgotten on the next one added.
 */
export function HostSettingsForm({ schemaId }: { schemaId: string }) {
  const { forms, draftsRef, formDraftRevision, formsCheckingText } =
    useHostSettingsScope()
  const form = forms.find((entry) => entry.schema.id === schemaId)

  /**
   * The draft, re-applied as an EDIT rather than as a starting point.
   *
   * A `final-form` decorator runs once with the form instance on mount, and
   * `form.change` is the same call typing makes — so the restored values are
   * dirty, the card says there is something to save, and Save is enabled. A
   * field whose draft equals the stored value changes nothing and stays
   * pristine, which is correct: only the actual edits are restored.
   */
  const restoreDraft = useMemo(() => {
    const draft = draftsRef.current[schemaId]
    if (!draft) return undefined
    return [
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (formApi: any) => {
        formApi.batch(() => {
          for (const [key, value] of Object.entries(draft)) {
            formApi.change(key, value)
          }
        })
        return () => undefined
      },
    ]
    // Read once per mount, deliberately: this restores what was typed BEFORE
    // this form existed, and re-running it would fight the reader's cursor.
    // A proposal landing (AGL-2910) is the one other time it runs: the
    // revision moves, the renderer below remounts on its key, and the draft
    // — typed values and proposed ones together — is applied as edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schemaId, formDraftRevision])

  if (!form) return null
  const { schema, initialValues, onSubmit } = form
  return (
    <FormRenderer
      key={`${schemaId}:${formDraftRevision}`}
      /*
        ONE template for every form here (AGL-3258). The SEO section used to
        get a bespoke one that drew the four media controls inside its card,
        because the sections they belong beside were sub-forms in that same
        card and a media control rendered anywhere else read as free-floating.
        Those sections are cards now, so each media control is a card too and
        sits next to the card it is about — which is what the rest of the
        console does with them.
      */
      FormTemplate={CardDisplayFormTemplate}
      /*
        THE FIRST PRESS IS NEVER REFUSED FOR A LATE SERVER (AGL-4047).

        Every form here is seeded from the host document. Pressed while that
        read was still the cache's, Update waited on the server's
        confirmation and, when it ran past its deadline, was refused with
        "We could not confirm your site settings with the server yet". It is
        held instead, with the reason beside it, and comes on the moment the
        server answers.

        `keepDirtyOnReinitialize` is the other half, and the one that keeps
        the guard's protection. The confirmed document arrives as new
        initial values: a field the reader changed keeps what they typed and
        every other field follows the server, so the save carries the
        confirmed settings plus the edits, never the cached copy of the rest.
      */
      FormTemplateProps={{
        checkingText: formsCheckingText,
        checkingSubject: 'site settings',
      }}
      keepDirtyOnReinitialize
      componentMapper={hostSettingsComponentMapper}
      onSubmit={onSubmit}
      schema={schema}
      initialValues={initialValues}
      decorators={restoreDraft}
      /*
        `react-final-form`'s hook for watching state without subscribing a
        component to it — the renderer forwards unrecognised props to the form.
        Writing to a ref here is why a keystroke does not re-render the page.

        `dirty` gates it so an untouched form never shadows the host doc:
        without that, merely opening a section would pin its pristine values
        and a later snapshot could not seed it.
      */
      debug={(state: { values: Record<string, unknown>; dirty: boolean }) => {
        if (state.dirty) draftsRef.current[schema.id] = state.values
      }}
    />
  )
}

/**
 * The host document, the guarded saves and the drafts, for BOTH settings hubs.
 *
 * The forms this scope serves are split across two hubs: Basic details is a
 * question about the site as an object — its address and its name in the
 * console — and lives under Admin, while SEO and Tracking describe how the
 * published site behaves and stay under Setup. One save path serves all three.
 *
 * A module rather than a copy per hub, and the reason is `handleBasicSave`: it
 * carries the unconfirmed-seed guard (AGL-1358), and a second copy of a
 * guarded write is how the two come to drift and one of them silently stops
 * guarding. The listener, the drafts and the guard are one mechanism, so they
 * are lifted whole and each hub's sections layout mounts the same one.
 *
 * Mounted by a LAYOUT, never by a page. The drafts ref is the reason: sections
 * are routes, so the page being left is unmounted, and a half-typed edit only
 * survives the move because the ref sits above the route (AGL-2501).
 */
export function HostSettingsScopeProvider({
  children,
}: {
  children: ReactNode
}) {
  const { enqueueSnackbar } = useSnackbar()
  const { queueLoading } = useLoading()

  const { data: user } = useUser()
  const hostId = useHostId()
  const orgSlug = useOrgSlug()
  const host = useHostSubdomain()
  const router = useRouter()

  const {
    doc: {
      data,
      status,
      /**
       * A snapshot has arrived at least once, from cache or from the server
       * (AGL-1066). The Theme tab gates on this rather than on
       * `status === 'success'`, because a refused listen can now reach
       * `'error'` while `persistentLocalCache` is still serving the host doc
       * — and collapsing the whole tab to `null` mid-session, with the theme
       * right there in memory, is the outcome AGL-1066 decided against. When
       * nothing ever arrived there is genuinely nothing to render and this
       * is false, which is the case the `null` was written for.
       */
      hasEmitted: hostHasEmitted,
      /**
       * The host doc every form on this page is seeded from is unconfirmed
       * by the server (AGL-1358). All three writers below replace whole maps
       * rather than patching fields — the theme, the override patch, and the
       * entire details/SEO form — so a cached seed does not lose one edit,
       * it reverts everything the author did not touch.
       */
      fromCache: hostFromCache,
      listen: hostListen,
    },
    setDoc,
  } = useHost({ hostId })
  const [themeSaving, setThemeSaving] = useState(false)
  const [themeDraft, setThemeDraft] = useState<ThemeEditorProposedDraft | null>(
    null,
  )
  const proposeThemeDraft = useCallback((theme: HostTheme, key: string) => {
    setThemeDraft({ key, theme })
  }, [])
  const settleThemeDraft = useCallback(() => setThemeDraft(null), [])
  const logActivity = useHostActivityLogger(hostId)

  /**
   * A site owns the patch, not the copy (AGL-1021, AGL-3404): the editor
   * renders `theme ⊕ override`, so what comes back is the resolved view, and
   * what is stored is its difference from the picked theme. Editing `theme`
   * directly instead would fork the theme on the first colour change — an
   * installed one would have nothing left to take an update against, and a
   * built-in or saved one nothing left to restore.
   */
  const themeIsInstalled = Boolean(data?.themeInstalledFrom?.listingId)
  const resolvedTheme = useMemo(() => resolveSiteTheme(data), [data])

  /**
   * Writes `themeOverride` WHOLESALE.
   *
   * `mergeFields` and not `merge: true`: Firestore deep-merges maps, and a
   * patch is a map, so merging a new patch onto the old one takes their union
   * — every path ever overridden stays overridden and a per-field Reset
   * silently does nothing.
   */
  const handleWriteOverride = useCallback(
    async (value: unknown) => {
      /**
       * Refuse a patch computed from an unconfirmed seed (AGL-1358).
       *
       * The caller builds `value` by resolving the STORED patch against the
       * stored theme and re-diffing — both read off `data`, this listener —
       * and `mergeFields` then replaces the patch atomically. So a cached
       * seed does not fail to reset one path: it reinstates every override
       * the author has cleared since that snapshot, on a live site's theme.
       *
       * The verdict is returned rather than swallowed, so the card reports
       * a refusal instead of announcing a reset that never happened.
       */
      return writeGuardedBySeed(
        {
          subject: 'theme overrides',
          unreadable: status === 'error',
          fromCache: hostFromCache,
          listen: hostListen,
        },
        async () => {
          await setDoc(
            { themeOverride: value },
            { mergeFields: ['themeOverride'] },
          )
        },
      )
    },
    [setDoc, status, hostFromCache, hostListen],
  )

  const handleThemeSave = useCallback(
    async (theme: Aglyn.AglynHostTheme) => {
      setThemeSaving(true)
      const dequeueLoading = queueLoading()
      /**
       * Refuse a theme write seeded from an unconfirmed read (AGL-1358).
       *
       * `mergeFields` replaces the field atomically, deliberately, so cleared
       * colours do not linger from a deep merge — and, for the override, so
       * removing one stops overriding rather than unioning with the patch
       * already stored. That is also exactly why a stale seed is dangerous
       * here rather than merely wasteful: the editor is seeded from
       * `resolveSiteTheme(data)`, so `theme` carries EVERY token, not the one
       * that changed. Save a single colour against a cached seed and every
       * other token on a live site reverts to whatever the cache last held.
       *
       * The installed-theme branch is worse still: `themeOverridePatch` diffs
       * against the same stale `data`, so the patch it computes describes
       * differences from a theme that may no longer be the stored one.
       *
       * The guard WRAPS both branches — neither is reachable without a
       * verdict.
       */
      try {
        const verdict = await writeGuardedBySeed(
          {
            subject: 'theme',
            unreadable: status === 'error',
            fromCache: hostFromCache,
            listen: hostListen,
          },
          async () => {
            // Every theme is edited through its override (AGL-3404): the
            // picked theme — built-in, saved, installed or the default — is
            // never rewritten, which is what lets Restore and Save as custom
            // theme leave it intact. Only an installed theme's patch carries
            // a publisher hash to compare an update against.
            await setDoc(
              {
                themeOverride: overrideWriteValue(
                  themeOverridePatch(data, theme),
                  themeIsInstalled
                    ? (data?.themeInstalledFrom?.sha256 ?? null)
                    : null,
                ),
              },
              { mergeFields: ['themeOverride'] },
            )
          },
        )
        // A refusal leaves the editor exactly as the author left it, so the
        // colours they picked survive to be saved once the page reloads.
        if (!verdict.ok) {
          enqueueSnackbar(verdict.message, { variant: 'warning' })
        } else {
          enqueueSnackbar(
            themeIsInstalled ? 'Your changes are saved.' : 'Theme saved!',
            { variant: 'success' },
          )
          logActivity('Updated theme', { type: 'theme' })
        }
      } catch (e) {
        enqueueSnackbar(`Error: ${JSON.stringify(e)}`, { variant: 'error' })
      } finally {
        dequeueLoading()
        setThemeSaving(false)
      }
    },
    [
      enqueueSnackbar,
      queueLoading,
      setDoc,
      logActivity,
      themeIsInstalled,
      data,
      status,
      hostFromCache,
      hostListen,
    ],
  )

  /** The save itself. Only reachable through the guard above. */
  const runBasicSave = useCallback(
    async (
      fields: any,
      dequeueLoading: () => void,
      clearable: readonly string[] = [],
    ) => {
      const subdomainChanged =
        typeof fields.subdomain === 'string' &&
        fields.subdomain !== data?.subdomain
      const displayNameChanged =
        typeof fields.displayName === 'string' &&
        fields.displayName !== data?.displayName

      // A duplicate display name is allowed, so this check stays advisory.
      if (displayNameChanged) {
        try {
          const response = await authorizedFetch(
            user,
            '/api/hosts/validate-name',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ hostId, displayName: fields.displayName }),
            },
          )
          const validation = response.ok ? await response.json() : null
          if (validation?.displayNameCollision) {
            enqueueSnackbar(
              'Another of your sites already uses this name — saved ' +
                'anyway, but consider renaming one.',
              { variant: 'info', persist: false },
            )
          }
        } catch {
          // Advisory on network failure; the save proceeds.
        }
      }

      // The subdomain is the site's public address, so the server owns it
      // (AGL-642) — it revalidates and claims uniqueness transactionally
      // with the Admin SDK. This used to be a client write guarded only by
      // an advisory check, which meant the pattern/reserved/uniqueness rules
      // could be skipped entirely. The rules now reject a client write, so a
      // failure here has to abort rather than fall through to setDoc.
      let renamedTo: string | null = null
      if (subdomainChanged) {
        try {
          const response = await authorizedFetch(user, '/api/hosts/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hostId, subdomain: fields.subdomain }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) {
            dequeueLoading()
            const hint = payload?.suggestions?.length
              ? ` Try: ${payload.suggestions.join(', ')}`
              : ''
            return void enqueueSnackbar(
              (payload?.error ?? 'Could not change the subdomain.') + hint,
              { variant: 'warning', persist: false },
            )
          }
          renamedTo = String(payload?.subdomain ?? fields.subdomain)
        } catch {
          dequeueLoading()
          return void enqueueSnackbar(
            'Could not reach the server to change the subdomain.',
            { variant: 'error' },
          )
        }
      }

      /*
       * The name is written by the server, which re-fans it into every
       * member's `hostMemberships` row in the same request (AGL-3972) —
       * the row every site list and switcher reads. Written from here and
       * then pinged, the re-fan waited on this tab's write being
       * acknowledged, which the multi-tab cache can hold for a minute
       * (AGL-3806): a page left in that minute kept every list on the old
       * name for good. Awaited, and a refusal stops the save, as the
       * subdomain's does.
       */
      if (displayNameChanged) {
        try {
          const response = await authorizedFetch(
            user,
            '/api/hosts/sync-memberships',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ hostId, displayName: fields.displayName }),
            },
          )
          if (!response.ok) {
            const payload = await response.json().catch(() => null)
            dequeueLoading()
            return void enqueueSnackbar(
              payload?.error ?? 'Could not change the site name.',
              { variant: 'warning', persist: false },
            )
          }
        } catch {
          dequeueLoading()
          return void enqueueSnackbar(
            'Could not reach the server to change the site name.',
            { variant: 'error' },
          )
        }
      }

      // `subdomain` is server-owned above; the rules reject it from here.
      // `displayName` was written by the server just now.
      const clientFields = { ...fields }
      delete clientFields.subdomain
      delete clientFields.displayName
      /*
       * A CLEARED field has to be deleted, not left unmentioned. See
       * `CLEARABLE_TRACKING_PATHS` for why an omission reads as "unchanged"
       * and what that cost. Only the paths the submitting form owns are
       * considered, and only when the document actually holds a value — so
       * this writes nothing on a form that never carried the field.
       */
      const read = (source: any, path: string) =>
        path.split('.').reduce((value, key) => value?.[key], source)
      /*
       * Written as a NESTED object, not a dotted key. `setDoc` with `merge`
       * treats a dotted key as a literal field name — only `updateDoc` reads
       * it as a path — so `{'analytics.gtmContainerId': deleteField()}` would
       * store nothing and delete nothing, while still reporting success.
       */
      const bury = (target: any, path: string, value: unknown) => {
        const keys = path.split('.')
        const leaf = keys.pop() as string
        let node = target
        for (const key of keys) node = node[key] ??= {}
        node[leaf] = value
      }
      for (const path of clearable) {
        const submitted = read(clientFields, path)
        const blank = submitted == null || String(submitted).trim() === ''
        const stored = read(data, path)
        if (blank && stored != null && String(stored) !== '') {
          bury(clientFields, path, deleteField())
        }
      }
      await setDoc(clientFields, { merge: true })
        .then(() => {
          enqueueSnackbar('Saved!', { variant: 'success' })
          logActivity('Updated host settings', { type: 'host', id: hostId })
          // The subdomain addresses this page, so a rename leaves the
          // current URL pointing at nothing — the host guard would render
          // the designed 404 on a successful save. Follow it across.
          //
          // To the General section specifically: `basicSchema` is the only
          // form carrying a `subdomain` field, so it is the only save that can
          // reach here, and landing the author back on the card they just
          // saved is what the old URL was showing them.
          if (renamedTo && renamedTo !== host) {
            router.replace(
              buildRoute(Route.HOST_ADMIN_GENERAL, {
                orgSlug,
                host: renamedTo,
              }),
            )
          }
        })
        .catch((e) => {
          enqueueSnackbar(`Error: ${JSON.stringify(e)}`, { variant: 'error' })
        })
        .finally(() => {
          dequeueLoading()
        })
    },
    [
      enqueueSnackbar,
      queueLoading,
      setDoc,
      hostId,
      logActivity,
      data,
      user,
      router,
      orgSlug,
      host,
    ],
  )

  const handleBasicSave = useCallback(
    async (fields: any, clearable: readonly string[] = []) => {
      const dequeueLoading = queueLoading()
      /**
       * Refuse the whole save when the seed is unconfirmed (AGL-1358).
       *
       * `FormRenderer` is given `initialValues: data` — this listener — and
       * submits EVERY field it holds, not the ones that changed. So
       * `merge: true` protects nothing: the untouched fields are all in
       * `clientFields`, and a cached seed rewrites the site's details and SEO
       * to whatever the cache last held.
       *
       * The guard wraps the RENAME as well as the document write, and it has
       * to: `subdomainChanged` is decided by comparing the form against
       * `data?.subdomain`, so a stale seed can drive a public address change
       * that nobody asked for. Guarding only the `setDoc` would leave a site
       * renamed with none of the settings that were meant to go with it.
       */
      const verdict = await writeGuardedBySeed(
        {
          subject: 'site settings',
          unreadable: status === 'error',
          fromCache: hostFromCache,
          listen: hostListen,
        },
        async () => {
          await runBasicSave(fields, dequeueLoading, clearable)
        },
      )
      if (!verdict.ok) {
        dequeueLoading()
        // The form keeps its values, so the author can retry after reloading
        // rather than discovering later that nothing was stored.
        enqueueSnackbar(verdict.message, { variant: 'warning' })
        return false
      }
      return true
    },
    [queueLoading, runBasicSave, status, hostFromCache, hostListen, enqueueSnackbar],
  )

  /**
   * Half-typed values, per tab, so changing tab does not discard them.
   *
   * `TabPanel` renders `(keepMounted || value === context.value) && children`,
   * and this page passes no `keepMounted` — so the inactive panel is UNMOUNTED
   * and takes its form state with it. Typing into Display name, switching to
   * SEO and switching back lost the edit, with the card reading "UP TO DATE"
   * afterwards so that nothing on screen said anything had gone.
   *
   * `keepMounted` is the one-line answer and it is the wrong one: it would
   * mount every tab's cards at once — the logo card, the contact cards, the
   * theme cards — and every read behind them, on a page where four of the five
   * tabs are not being looked at. So the draft is hoisted above the panel
   * instead and the unmount is kept. This costs no reads: a ref holds values
   * that are already in memory, mounts nothing and subscribes nothing.
   *
   * A REF rather than state, and that is load-bearing twice over. It is
   * written on every keystroke, so state would re-render the whole page each
   * time; and a re-render that changed a FormTemplate's identity would
   * remount the form and blow away the very input being typed into.
   */
  const draftsRef = useRef<Record<string, Record<string, unknown>>>({})

  /**
   * A proposal from a plugin zone (AGL-2910), put in the owning form's DRAFT
   * beside whatever was typed, by field name — `seo.agent.whenToUse` — rather
   * than written anywhere. The revision is what makes the mounted form apply
   * it: `HostSettingsForm` keys its renderer on it and re-applies the draft
   * as edits, so the card reads as changed and Update is the write. Field
   * names go after the typed values, so a proposed field wins over a stale
   * draft of the same field.
   *
   * ROUTED BY FIELD NAME, not by a schema id the caller passes (AGL-3258).
   * The SEO zone's own proposal spans `seo.title`, `seo.entity.*` and
   * `seo.agent.*`, and those are three cards now — a caller naming one schema
   * would have to know which, and would silently drop whatever it guessed
   * wrong about. `fieldOwner` is built from the schemas themselves, so a
   * field added to a card is routable the moment it exists.
   *
   * A proposed name no form declares is IGNORED rather than parked in some
   * default form's draft, where it would mark that card dirty over a value
   * nothing renders and no save could write.
   */
  const [formDraftRevision, setFormDraftRevision] = useState(0)
  const proposeFormDraft = useCallback(
    (values: Record<string, string>) => {
      const routed = new Map<string, Record<string, string>>()
      for (const [name, value] of Object.entries(values)) {
        const schemaId = fieldOwner.get(name)
        if (!schemaId) continue
        const bucket = routed.get(schemaId) ?? {}
        bucket[name] = value
        routed.set(schemaId, bucket)
      }
      if (!routed.size) return
      for (const [schemaId, bucket] of routed) {
        draftsRef.current[schemaId] = {
          ...(draftsRef.current[schemaId] ?? {}),
          ...bucket,
        }
      }
      setFormDraftRevision((revision) => revision + 1)
    },
    [],
  )

  /*
   * Seeded from the HOST DOCUMENT, always — never from the draft.
   *
   * Seeding from the draft restores the text and loses the fact that it is
   * unsaved: `initialValues` is what the form compares against to decide it is
   * pristine, so a form seeded with its own draft reports NO changes. The card
   * then reads "Up to date" over an edit nobody has written, which is the same
   * misleading signal as the defect this whole fix is about, and its Save is
   * disabled so the reader cannot even act on it.
   *
   * The draft is applied on top instead, as a real edit — see `restoreDraft`.
   */
  const seedFor = (_schemaId: string) => data

  /**
   * Retire a draft once its values are SAVED. Without this a reader who saved
   * and came back would keep being shown the draft — a stale copy of what they
   * had already committed, indistinguishable from an edit still pending.
   */
  const saveAndClearDraft = async (
    schemaId: string,
    fields: any,
    clearable?: readonly string[],
  ) => {
    const saved = await handleBasicSave(fields, clearable)
    if (saved) delete draftsRef.current[schemaId]
  }

  /**
   * The zone this site READS as, before it names one of its own (AGL-3252).
   *
   * The workspace's, or UTC where the workspace has not said either — which
   * is the same question `resolveSiteTimeZone` answers for the published
   * site, asked here with the host deliberately left out, so the answer is
   * what this site would fall back TO rather than what it currently does.
   *
   * GATED ON `ready`, and this is a claim rather than an action: the org doc
   * is undefined during the loading window, `resolveSiteTimeZone` answers UTC
   * for an absent one, and a placeholder reading "Same as the workspace —
   * UTC" would tell a Chicago workspace something false about itself for as
   * long as the read takes. Empty until the answer is trustworthy; the schema
   * drops the zone from its copy rather than guessing (AGL-1916, AGL-1380).
   */
  const { org, ready: orgReady } = useCurrentOrg()
  const inheritedTimeZone = orgReady
    ? Aglyn.resolveSiteTimeZone(org as never)
    : ''
  const basicSchema = useMemo(
    () => buildBasicSchema(inheritedTimeZone),
    [inheritedTimeZone],
  )

  /*
    Memoized on the document, because it is a NEW object whenever the email
    is filled in from the one-block copy, and a form handed new initial
    values on every render re-initializes and drops whatever is being typed.
  */
  const businessDetailsInitialValues = useMemo(
    () => businessDetailsSeed(seedFor(businessDetailsSchema.id)),
    // `seedFor` reads `data` and nothing else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data],
  )

  const forms = [
    {
      schema: basicSchema,
      initialValues: seedFor(basicSchema.id),
      // Wrapped, never passed by reference: the renderer calls
      // `onSubmit(values, formApi, callback)`, and a bare handler would take
      // the form API as its `clearable` argument.
      onSubmit: (fields: any) =>
        saveAndClearDraft(basicSchema.id, fields, CLEARABLE_HOST_PATHS),
    },
    /*
      Business details (AGL-4136). Seeded with the site's ONE email in the
      Email field, so a site whose email so far lived only in the one-block
      copy shows it there. The save writes the canonical paths and mirrors
      the email and the formatted address into the `business` copies, and it
      is the only form entitled to read their absence as "cleared": an email
      cleared here has to leave its copy too, or the fallback would bring it
      straight back.
    */
    {
      schema: businessDetailsSchema,
      initialValues: businessDetailsInitialValues,
      onSubmit: (fields: any) =>
        saveAndClearDraft(
          businessDetailsSchema.id,
          businessDetailsWrite(fields, data),
          BUSINESS_DETAILS_CLEARABLE_PATHS,
        ),
    },
    {
      schema: seoSchema,
      initialValues: seedFor(seoSchema.id),
      // The only form carrying `seo.titlePattern`, so the only one entitled
      // to read its absence as "cleared" (AGL-3197). Handing the list to the
      // Entity or Business details card would wipe the pattern every time
      // somebody saved an address.
      onSubmit: (fields: any) =>
        saveAndClearDraft(seoSchema.id, fields, CLEARABLE_SEO_PATHS),
    },
    /*
      The cards the SEO section's sub-forms became (AGL-3258). Each submits
      only its own fields and the write is `merge: true`, and Firestore
      deep-merges a map — so saving Local business writes its fields without
      touching the rest of `seo.entity`, and the base card above writes the
      titles without touching either.

      None of them takes a clearable list: a path handed to a form that does
      not submit it reads as cleared on every save.
    */
    {
      schema: seoEntitySchema,
      initialValues: seedFor(seoEntitySchema.id),
      onSubmit: (fields: any) =>
        saveAndClearDraft(seoEntitySchema.id, fields),
    },
    {
      schema: seoLocalBusinessSchema,
      initialValues: seedFor(seoLocalBusinessSchema.id),
      onSubmit: (fields: any) =>
        saveAndClearDraft(seoLocalBusinessSchema.id, fields),
    },
    {
      schema: seoAgentSchema,
      initialValues: seedFor(seoAgentSchema.id),
      onSubmit: (fields: any) => saveAndClearDraft(seoAgentSchema.id, fields),
    },
    {
      schema: seoVerificationSchema,
      initialValues: seedFor(seoVerificationSchema.id),
      // The only form carrying the verification tokens, so the only one
      // entitled to read their absence as "cleared" (AGL-3399).
      onSubmit: (fields: any) =>
        saveAndClearDraft(
          seoVerificationSchema.id,
          verificationFields(fields),
          CLEARABLE_VERIFICATION_PATHS,
        ),
    },
    {
      schema: seoAdsTxtSchema,
      initialValues: seedFor(seoAdsTxtSchema.id),
      // The only form carrying the ad seller files, so the only one entitled
      // to read their absence as "cleared".
      onSubmit: (fields: any) =>
        saveAndClearDraft(
          seoAdsTxtSchema.id,
          fields,
          CLEARABLE_ADS_TXT_PATHS,
        ),
    },
    {
      schema: trackingSchema,
      initialValues: seedFor(trackingSchema.id),
      // The only form that owns the tracking ids, so the only one entitled to
      // read their absence as "cleared".
      onSubmit: (fields: any) =>
        saveAndClearDraft(trackingSchema.id, fields, CLEARABLE_TRACKING_PATHS),
    },
  ]


  const hostChecking = isSeedChecking({
    fromCache: hostFromCache,
    unreadable: status === 'error',
  })
  const formsCheckingText = hostChecking
    ? seedCheckingText('site settings')
    : undefined
  // The subjects match the guards' in `handleThemeSave` and
  // `handleWriteOverride`, so the hold and a refusal name the same thing.
  const themeCheckingText = hostChecking ? seedCheckingText('theme') : undefined
  const themeOverridesCheckingText = hostChecking
    ? seedCheckingText('theme overrides')
    : undefined

  const scope = useMemo<HostSettingsScope>(
    () => ({
      hostId,
      data,
      hostHasEmitted,
      resolvedTheme,
      themeSaving,
      handleThemeSave,
      handleWriteOverride,
      themeDraft,
      proposeThemeDraft,
      settleThemeDraft,
      forms,
      draftsRef,
      proposeFormDraft,
      formDraftRevision,
      formsCheckingText,
      themeCheckingText,
      themeOverridesCheckingText,
    }),
    [
      hostId,
      data,
      hostHasEmitted,
      resolvedTheme,
      themeSaving,
      handleThemeSave,
      handleWriteOverride,
      themeDraft,
      proposeThemeDraft,
      settleThemeDraft,
      forms,
      proposeFormDraft,
      formDraftRevision,
      formsCheckingText,
      themeCheckingText,
      themeOverridesCheckingText,
    ],
  )

  return (
    <HostSettingsScopeContext.Provider value={scope}>
      {children}
    </HostSettingsScopeContext.Provider>
  )
}

HostSettingsScopeProvider.displayName = 'HostSettingsScopeProvider'
