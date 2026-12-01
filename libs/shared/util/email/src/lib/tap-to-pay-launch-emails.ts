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

/*==========================================
 * TAP TO PAY ON IPHONE: THE LAUNCH EMAIL AND PUSH (AGL-4061).
 *
 * Apple asks a Tap to Pay on iPhone partner for two things on the day it is
 * released: a dedicated launch email to every eligible merchant, built on
 * Apple's "Launch" email, and a push notification in Apple's "Value
 * proposition" words. Both carry APPLE'S APPROVED COPY, word for word, from
 * Apple's Tap to Pay on iPhone marketing copy and legal disclaimers (US):
 * Apple's review compares them, so nothing here is reworded. Every string
 * Apple wrote lives in `TAP_TO_PAY_APPLE_COPY`, the one place a spec pins.
 *
 * What is ours, and kept apart: the subject (Apple's own advertising
 * sentence, with the partner product filled in), the three steps (Apple's
 * template asks the partner to write its own), the preferences line and the
 * footer.
 *
 * Apple's rules this follows:
 * - The name is always "Tap to Pay on iPhone": never shortened, never with
 *   "Apple" in front.
 * - Lead with the hero message and visual; no offer or incentive (the
 *   template's offer tile is left out).
 * - The full disclaimer is in the email itself, with the Apple Pay
 *   disclaimer (the copy names Apple Pay) and the Store and Forward one (the
 *   copy says Apple doesn't store card numbers). The Contactless Indicator
 *   disclaimer goes with Apple's visual, whose card shows that mark.
 * - Apple's visual is never drawn, generated or stock-sourced. The email
 *   shows Apple's own image from a hosted address the deployment configures
 *   (`TAP_TO_PAY_LAUNCH_IMAGE_URL_ENV`); the file is not in this public
 *   repository. With no address the email is complete without it.
 *
 * It is a PRODUCT email (the house rule for product tips): someone who said
 * No to product email is never sent it, and it carries a link to that switch
 * in its body and in `List-Unsubscribe`.
 *=========================================*/

import type {
  SystemEmailDefaultBlock,
  SystemEmailMergeToken,
  SystemEmailTemplateDefinition,
} from './system-email-catalog'

/**
 * The app Tap to Pay on iPhone is available with: Apple's "[partner product]".
 * A literal on purpose: it is the App Store app's own name, which Apple's
 * approved copy must quote exactly, and this library may not import the
 * configured brand. Everything else here reads this constant.
 */
export const TAP_TO_PAY_PARTNER_APP = 'Aglyn POS'

/**
 * Apple's approved words, verbatim (Tap to Pay on iPhone Marketing Guide and
 * copy blocks, US, September 2026). `[partner product]` and `[Partner Name]`
 * are filled with {@link TAP_TO_PAY_PARTNER_APP}; Apple's "[now]" is kept,
 * which Apple allows from launch through the first six months.
 */
export const TAP_TO_PAY_APPLE_COPY = {
  /** Apple's headline, the capability's name. */
  name: 'Tap to Pay on iPhone',
  /** Value proposition subheadline, as Apple's Launch email leads with it. */
  subheadline: 'Accept contactless payments right on your iPhone.',
  /** Value proposition advertising copy, with the partner product filled in. */
  intro:
    `Tap to Pay on iPhone is now available with ${TAP_TO_PAY_PARTNER_APP}. ` +
    'That means you can accept all types of in-person, contactless payments—from physical debit and credit cards to Apple Pay and other digital wallets. Right on your iPhone.',
  /**
   * One of Apple's approved calls to action, the one the in-app announcement
   * uses. Not "Get started with Tap to Pay on iPhone": system email buttons
   * are drawn in capitals, and "IPHONE" is not how Apple's name may appear.
   */
  cta: 'Enable now',
  /** The Launch email's three tiles: Apple's subheadlines and advertising copy. */
  tiles: [
    {
      heading: 'Expand where you do business.',
      body: 'Reach more customers, accept payments on the go, and explore new setups, like line busting. All you need is your iPhone.',
    },
    {
      heading: 'Streamline checkout with no additional hardware.',
      body: 'Tap to Pay on iPhone is easy to set up and use. No card readers or terminals required.',
    },
    {
      heading: 'Privacy and security of iPhone built in.',
      body: 'Apple doesn’t store card numbers on Apple servers, helping protect your business and customer data.*',
    },
  ],
  /** The Launch email's steps tile heading (Apple's "Easy" subheadline). */
  stepsHeading: 'Get started in a few steps.',
  /** Apple's short disclaimer. */
  termsApply: 'Terms apply.',
  /** Apple's full disclaimer. */
  fullDisclaimer:
    'Tap to Pay on iPhone requires a supported payment app and the latest version of iOS. Update to the latest version by going to Settings > General > Software Update. Some contactless cards may not be accepted by your payment app. Transaction limits may apply. Tap to Pay on iPhone is not available in all markets. For Tap to Pay on iPhone countries and regions, see https://developer.apple.com/tap-to-pay/regions/.',
  /** For a communication that mentions Apple Pay. */
  applePayDisclaimer:
    'Apple Pay is a service provided by Apple Payments Services LLC, a subsidiary of Apple Inc. Neither Apple Inc. nor Apple Payments Services LLC is a bank. Any card used in Apple Pay is offered by the card issuer.',
  /** For a communication with the "Apple doesn't store card numbers on Apple servers" block. */
  storeAndForwardDisclaimer:
    '*Encrypted card numbers are temporarily stored on iPhone only for transactions made in Store and Forward mode.',
  /** For a communication that shows the Contactless Indicator mark (the card in Apple's visual does). */
  contactlessIndicatorDisclaimer:
    'The Contactless Indicator mark, consisting of four graduating arcs, is a trademark owned by and used with permission of EMVCo, LLC.',
  /** Push notification copy, "Value proposition". */
  push: {
    title: 'Accept in-person payments with Tap to Pay on iPhone.',
    body: 'Accept in-person, contactless payments right on your iPhone, from physical debit and credit cards to Apple Pay and other digital wallets. Terms apply.',
    /** Apple's push CTA; a push has no button, so it names the action the tap takes. */
    cta: 'Get started',
  },
} as const

/** The system email's key. Never rename: it is the Firestore id of a staff design. */
export const TAP_TO_PAY_LAUNCH_EMAIL_KEY = 'tap-to-pay-iphone-launch'

/**
 * The deployment setting holding the https address of Apple's hosted Launch
 * email image (the card-to-iPhone hero). Unset: the email goes without it.
 */
export const TAP_TO_PAY_LAUNCH_IMAGE_URL_ENV = 'TAP_TO_PAY_LAUNCH_IMAGE_URL'

/** Subject: Apple's own advertising sentence, with the partner product filled in. */
export const TAP_TO_PAY_LAUNCH_SUBJECT = `Tap to Pay on iPhone is now available with ${TAP_TO_PAY_PARTNER_APP}`

/** Preheader: Apple's value proposition subheadline. */
export const TAP_TO_PAY_LAUNCH_PREHEADER = TAP_TO_PAY_APPLE_COPY.subheadline

/** Our own three steps (Apple's template asks for the partner's), naming the app's real screens. */
export const TAP_TO_PAY_LAUNCH_STEPS = [
  `1. Open ${TAP_TO_PAY_PARTNER_APP} on your iPhone and sign in.`,
  '2. In the register’s menu, choose Card readers, then Set up Tap to Pay on iPhone.',
  '3. Accept in-person, contactless payments—right on iPhone.',
] as const

/** The disclaimers every send carries, in Apple's order. */
export const TAP_TO_PAY_LAUNCH_DISCLAIMERS = [
  TAP_TO_PAY_APPLE_COPY.fullDisclaimer,
  TAP_TO_PAY_APPLE_COPY.applePayDisclaimer,
  TAP_TO_PAY_APPLE_COPY.storeAndForwardDisclaimer,
] as const

/** The merge values one send supplies. */
export interface TapToPayLaunchEmailValues {
  /** The workspace the email is about, for the footer. */
  orgName: string
  /** Where the button opens. */
  ctaUrl: string
  /** The product email switch in account settings. */
  preferencesUrl: string
  /** Apple's hosted Launch image, https; absent sends without it. */
  imageUrl?: string | null
}

const ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ESCAPE[char] ?? char)

/** Only an https address is shown; anything else is no image. */
export function tapToPayLaunchImageUrl(raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

/**
 * The merge values for one send. The image and its Contactless Indicator
 * disclaimer come together or not at all.
 */
export function tapToPayLaunchMergeValues(values: TapToPayLaunchEmailValues): Record<string, string> {
  const image = tapToPayLaunchImageUrl(values.imageUrl)
  return {
    'org.name': values.orgName,
    'ttp.ctaUrl': values.ctaUrl,
    preferencesUrl: values.preferencesUrl,
    'ttp.heroHtml': image
      ? `<img src="${escapeHtml(image)}" alt="${escapeHtml('A card held to an iPhone to pay')}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;margin:0 auto;" />`
      : '',
    'ttp.visualDisclaimer': image ? TAP_TO_PAY_APPLE_COPY.contactlessIndicatorDisclaimer : '',
  }
}

/**
 * The plain-text part, the same words in the same order: the last-resort
 * copy when a render produces nothing, and what a text-only reader sees.
 */
export function tapToPayLaunchEmailText(values: TapToPayLaunchEmailValues): string {
  const merge = tapToPayLaunchMergeValues(values)
  const copy = TAP_TO_PAY_APPLE_COPY
  return [
    copy.name,
    copy.subheadline,
    copy.intro,
    `${copy.cta}: ${values.ctaUrl}`,
    ...copy.tiles.map((tile) => `${tile.heading}\n${tile.body}`),
    `${copy.stepsHeading}\n${TAP_TO_PAY_LAUNCH_STEPS.join('\n')}`,
    copy.termsApply,
    ...TAP_TO_PAY_LAUNCH_DISCLAIMERS,
    ...(merge['ttp.visualDisclaimer'] ? [merge['ttp.visualDisclaimer']] : []),
    `Change what you are emailed about: ${values.preferencesUrl}`,
  ].join('\n\n')
}

function tokens(origin: string): SystemEmailMergeToken[] {
  return [
    { name: 'org.name', description: 'The workspace whose store can take Tap to Pay on iPhone', sample: 'Test Org' },
    {
      name: 'ttp.ctaUrl',
      description: `Where the button opens: the store’s Point of sale page, which opens Card readers in ${TAP_TO_PAY_PARTNER_APP}`,
      // The console route's own form: a page a link opens, not storage.
      sample: `${origin}/[orgSlug]/hosts/[host]/products/pos?setUp=tapToPay`,
    },
    {
      name: 'ttp.heroHtml',
      description: 'Apple’s Launch email image from its hosted address (blank when none is configured)',
      sample: '<!-- Apple’s Launch email image, when its hosted address is configured -->',
    },
    {
      name: 'ttp.visualDisclaimer',
      description: 'Apple’s Contactless Indicator disclaimer, sent with Apple’s image only',
      sample: TAP_TO_PAY_APPLE_COPY.contactlessIndicatorDisclaimer,
    },
    {
      name: 'preferencesUrl',
      description: 'The product email switch in account settings',
      sample: `${origin}/manage/user/emails`,
    },
  ]
}

/** The Launch email's blocks: Apple's layout, top to bottom, without the offer tile. */
export const TAP_TO_PAY_LAUNCH_EMAIL_BODY: readonly SystemEmailDefaultBlock[] = [
  { block: 'text', text: TAP_TO_PAY_APPLE_COPY.name, variant: 'heading' },
  { block: 'text', text: TAP_TO_PAY_APPLE_COPY.subheadline, variant: 'subheading' },
  { block: 'text', text: TAP_TO_PAY_APPLE_COPY.intro, variant: 'body' },
  { block: 'button', label: TAP_TO_PAY_APPLE_COPY.cta, href: '{{ttp.ctaUrl}}' },
  { block: 'html', html: '{{ttp.heroHtml}}' },
  ...TAP_TO_PAY_APPLE_COPY.tiles.flatMap((tile): SystemEmailDefaultBlock[] => [
    { block: 'text', text: tile.heading, variant: 'subheading' },
    { block: 'text', text: tile.body, variant: 'body' },
  ]),
  { block: 'text', text: TAP_TO_PAY_APPLE_COPY.stepsHeading, variant: 'subheading' },
  { block: 'text', text: TAP_TO_PAY_LAUNCH_STEPS.join('\n'), variant: 'body' },
  { block: 'text', text: TAP_TO_PAY_APPLE_COPY.termsApply, variant: 'caption' },
  ...TAP_TO_PAY_LAUNCH_DISCLAIMERS.map((text): SystemEmailDefaultBlock => ({ block: 'text', text, variant: 'caption' })),
  { block: 'text', text: '{{ttp.visualDisclaimer}}', variant: 'caption' },
  { block: 'text', text: 'Change what you are emailed about: {{preferencesUrl}}', variant: 'caption' },
]

export function tapToPayLaunchSystemEmailTemplates(origin: string): SystemEmailTemplateDefinition[] {
  return [
    {
      key: TAP_TO_PAY_LAUNCH_EMAIL_KEY,
      name: 'Tap to Pay on iPhone: launch',
      description:
        `Sent once, on the day Tap to Pay on iPhone is released in ${TAP_TO_PAY_PARTNER_APP}, to the people who can use it: ` +
        'the owner and admins of a workspace whose US store can take card payments at a register, and the ' +
        'members who have run its register. Apple’s Launch email, in Apple’s approved words. Staff send it ' +
        'from the launch command (docs/TAP_TO_PAY_LAUNCH.md); it is never sent on its own.',
      deliveredBy: 'resend',
      defaultSubject: TAP_TO_PAY_LAUNCH_SUBJECT,
      defaultPreheader: TAP_TO_PAY_LAUNCH_PREHEADER,
      mergeTokens: tokens(origin),
      defaultBody: TAP_TO_PAY_LAUNCH_EMAIL_BODY,
      footerReason:
        'You’re receiving this because {{org.name}} takes payments with {{brand.productName}} and you can use its register.',
      source: 'libs/plugins/commerce/src/lib/server/tap-to-pay-launch.ts',
    },
  ]
}
