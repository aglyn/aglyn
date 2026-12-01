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

import { getSystemEmailTemplate } from './system-email-catalog'
import {
  TAP_TO_PAY_APPLE_COPY,
  TAP_TO_PAY_LAUNCH_DISCLAIMERS,
  TAP_TO_PAY_LAUNCH_EMAIL_BODY,
  TAP_TO_PAY_LAUNCH_EMAIL_KEY,
  TAP_TO_PAY_LAUNCH_PREHEADER,
  TAP_TO_PAY_LAUNCH_SUBJECT,
  tapToPayLaunchEmailText,
  tapToPayLaunchImageUrl,
  tapToPayLaunchMergeValues,
} from './tap-to-pay-launch-emails'

/*
 * Apple's approved strings, typed here a second time from Apple's Tap to Pay
 * on iPhone marketing copy and legal disclaimers (US, September 2026), so a
 * change to the copy module fails until someone has checked it against
 * Apple's document again. Apple's file itself is never kept in the repo.
 */
const APPLE = {
  name: 'Tap to Pay on iPhone',
  subheadline: 'Accept contactless payments right on your iPhone.',
  intro:
    'Tap to Pay on iPhone is now available with Aglyn POS. That means you can accept all types of in-person, contactless payments—from physical debit and credit cards to Apple Pay and other digital wallets. Right on your iPhone.',
  cta: 'Enable now',
  tiles: [
    [
      'Expand where you do business.',
      'Reach more customers, accept payments on the go, and explore new setups, like line busting. All you need is your iPhone.',
    ],
    [
      'Streamline checkout with no additional hardware.',
      'Tap to Pay on iPhone is easy to set up and use. No card readers or terminals required.',
    ],
    [
      'Privacy and security of iPhone built in.',
      'Apple doesn’t store card numbers on Apple servers, helping protect your business and customer data.*',
    ],
  ],
  stepsHeading: 'Get started in a few steps.',
  termsApply: 'Terms apply.',
  fullDisclaimer:
    'Tap to Pay on iPhone requires a supported payment app and the latest version of iOS. Update to the latest version by going to Settings > General > Software Update. Some contactless cards may not be accepted by your payment app. Transaction limits may apply. Tap to Pay on iPhone is not available in all markets. For Tap to Pay on iPhone countries and regions, see https://developer.apple.com/tap-to-pay/regions/.',
  applePay:
    'Apple Pay is a service provided by Apple Payments Services LLC, a subsidiary of Apple Inc. Neither Apple Inc. nor Apple Payments Services LLC is a bank. Any card used in Apple Pay is offered by the card issuer.',
  storeAndForward:
    '*Encrypted card numbers are temporarily stored on iPhone only for transactions made in Store and Forward mode.',
  contactlessIndicator:
    'The Contactless Indicator mark, consisting of four graduating arcs, is a trademark owned by and used with permission of EMVCo, LLC.',
  pushTitle: 'Accept in-person payments with Tap to Pay on iPhone.',
  pushBody:
    'Accept in-person, contactless payments right on your iPhone, from physical debit and credit cards to Apple Pay and other digital wallets. Terms apply.',
  pushCta: 'Get started',
}

const VALUES = {
  orgName: 'Acme Builders',
  ctaUrl: 'https://console.example.test/acme/hosts/shop/products/pos?setUp=tapToPay',
  preferencesUrl: 'https://console.example.test/manage/user/emails',
}

describe('Tap to Pay on iPhone launch copy (AGL-4061)', () => {
  it('holds Apple’s approved words exactly', () => {
    expect(TAP_TO_PAY_APPLE_COPY.name).toBe(APPLE.name)
    expect(TAP_TO_PAY_APPLE_COPY.subheadline).toBe(APPLE.subheadline)
    expect(TAP_TO_PAY_APPLE_COPY.intro).toBe(APPLE.intro)
    expect(TAP_TO_PAY_APPLE_COPY.cta).toBe(APPLE.cta)
    expect(TAP_TO_PAY_APPLE_COPY.tiles.map((tile) => [tile.heading, tile.body])).toEqual(APPLE.tiles)
    expect(TAP_TO_PAY_APPLE_COPY.stepsHeading).toBe(APPLE.stepsHeading)
    expect(TAP_TO_PAY_APPLE_COPY.termsApply).toBe(APPLE.termsApply)
    expect(TAP_TO_PAY_APPLE_COPY.fullDisclaimer).toBe(APPLE.fullDisclaimer)
    expect(TAP_TO_PAY_APPLE_COPY.applePayDisclaimer).toBe(APPLE.applePay)
    expect(TAP_TO_PAY_APPLE_COPY.storeAndForwardDisclaimer).toBe(APPLE.storeAndForward)
    expect(TAP_TO_PAY_APPLE_COPY.contactlessIndicatorDisclaimer).toBe(APPLE.contactlessIndicator)
  })

  it('holds Apple’s Value proposition push copy exactly', () => {
    expect(TAP_TO_PAY_APPLE_COPY.push).toEqual({ title: APPLE.pushTitle, body: APPLE.pushBody, cta: APPLE.pushCta })
  })

  it('always names it in full, never with Apple in front, and makes no offer', () => {
    const every = [
      TAP_TO_PAY_LAUNCH_SUBJECT,
      TAP_TO_PAY_LAUNCH_PREHEADER,
      tapToPayLaunchEmailText({ ...VALUES, imageUrl: 'https://cdn.example.test/hero.jpg' }),
      TAP_TO_PAY_APPLE_COPY.push.title,
      TAP_TO_PAY_APPLE_COPY.push.body,
    ].join('\n')
    expect(every.match(/Tap to Pay(?! on iPhone)/g)).toBeNull()
    expect(every).not.toMatch(/Apple Tap to Pay/)
    expect(every).not.toMatch(/\[[^\]]*\]/)
    expect(every).not.toMatch(/limited time|\boffer\b|\bfree\b|discount|% off/i)
  })

  it('is a system email in the catalog, with Apple’s blocks in Apple’s order', () => {
    const definition = getSystemEmailTemplate(TAP_TO_PAY_LAUNCH_EMAIL_KEY)
    expect(definition?.deliveredBy).toBe('resend')
    expect(definition?.defaultSubject).toBe('Tap to Pay on iPhone is now available with Aglyn POS')
    expect(definition?.defaultPreheader).toBe(APPLE.subheadline)
    expect(definition?.footerReason).toContain('{{org.name}}')
    const words = TAP_TO_PAY_LAUNCH_EMAIL_BODY.map((block) =>
      block.block === 'text' ? block.text : block.block === 'button' ? block.label : block.html,
    )
    expect(words.slice(0, 4)).toEqual([APPLE.name, APPLE.subheadline, APPLE.intro, APPLE.cta])
    expect(words).toEqual(
      expect.arrayContaining([...APPLE.tiles.flat(), APPLE.termsApply, APPLE.fullDisclaimer, APPLE.applePay, APPLE.storeAndForward]),
    )
    // Every token the body uses is declared, so the render never leaves a hole.
    const declared = new Set(definition?.mergeTokens.map((token) => token.name))
    for (const word of words) {
      for (const [, token] of word.matchAll(/\{\{([^}]+)\}\}/g)) expect(declared.has(token as string)).toBe(true)
    }
  })

  it('carries every disclaimer in the plain-text part, and the visual’s only with Apple’s image', () => {
    const withoutImage = tapToPayLaunchEmailText(VALUES)
    for (const disclaimer of TAP_TO_PAY_LAUNCH_DISCLAIMERS) expect(withoutImage).toContain(disclaimer)
    expect(withoutImage).toContain(VALUES.ctaUrl)
    expect(withoutImage).toContain(VALUES.preferencesUrl)
    expect(withoutImage).not.toContain(APPLE.contactlessIndicator)
    expect(tapToPayLaunchEmailText({ ...VALUES, imageUrl: 'https://cdn.example.test/hero.jpg' })).toContain(
      APPLE.contactlessIndicator,
    )
  })

  it('shows Apple’s image only from an https address, escaped', () => {
    expect(tapToPayLaunchImageUrl('http://cdn.example.test/hero.jpg')).toBeNull()
    expect(tapToPayLaunchImageUrl('javascript:alert(1)')).toBeNull()
    expect(tapToPayLaunchImageUrl('')).toBeNull()
    expect(tapToPayLaunchMergeValues(VALUES)['ttp.heroHtml']).toBe('')
    expect(tapToPayLaunchMergeValues(VALUES)['ttp.visualDisclaimer']).toBe('')
    const merge = tapToPayLaunchMergeValues({ ...VALUES, imageUrl: 'https://cdn.example.test/hero.jpg?a=1&b="2"' })
    expect(merge['ttp.heroHtml']).toContain('src="https://cdn.example.test/hero.jpg?a=1&amp;b=%222%22"')
    expect(merge['ttp.visualDisclaimer']).toBe(APPLE.contactlessIndicator)
  })
})
