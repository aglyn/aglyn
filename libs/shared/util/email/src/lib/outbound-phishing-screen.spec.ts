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

import {
  brandClaimedByName,
  brandForSubdomainLabel,
  describePhishingScreenSignals,
  isPublicUrlShortenerHost,
  linkHostsIn,
  lookalikeBrandForHost,
  OUTBOUND_REVIEW_YOUNG_DAYS,
  PHISHING_SCREEN_BRANDS,
  phishingSignalTier,
  registrableDomain,
  screenOutboundEmail,
  signalsThatHold,
  visibleTextOf,
} from './outbound-phishing-screen'

/**
 * The outbound phishing screen (AGL-3356).
 *
 * Two halves, weighted the same: the incident's own messages HOLD, and the
 * ordinary mail a young merchant sends — a hotel that mentions Booking.com,
 * a bakery with apples, a shop that sells on Amazon — does NOT. A screen that
 * only had the first half tested would pass while holding every newsletter.
 */

const OWN = {
  ownNames: ['Harbor View Hotel', 'harborview'],
  ownDomains: ['harborview.aglyn.app', 'harborviewhotel.com'],
}

describe('the incident', () => {
  it('holds the Poshmark workflow email on its lookalike link', () => {
    const verdict = screenOutboundEmail({
      subject: 'Poshmark Order #88213',
      bodies: [
        'Hi! One of the items from your Seller Account has finally sold. ' +
          'Details: https://poshmark.id63835663.shop/order/88213',
      ],
      ...OWN,
    })
    expect(verdict.hold).toBe(true)
    expect(verdict.signals).toContainEqual({
      code: 'lookalike-link',
      brand: 'poshmark',
      host: 'poshmark.id63835663.shop',
    })
  })

  it('holds it even from a workspace NAMED Poshmark', () => {
    // The sibling account was an org called "Poshmark". A name is the
    // cheapest thing a fraudster controls, so it never excuses the link.
    const verdict = screenOutboundEmail({
      subject: 'Poshmark Order',
      bodies: ['Details: https://poshmark.id63835663.shop/o'],
      ownNames: ['Poshmark'],
      ownDomains: ['poshmark.aglyn.app'],
    })
    expect(verdict.hold).toBe(true)
  })

  it('holds a Booking.com-style guest feedback lure linking elsewhere', () => {
    const verdict = screenOutboundEmail({
      subject: 'Shared feedback regarding your property',
      fromName: 'PropertyAssistant',
      preheader: 'A guest left a complaint on Booking.com',
      bodies: [
        '<p>Dear partner, a guest complaint regarding your property was ' +
          'filed via Booking.com. <a href="https://guest-portal-review.top/c/9x">View the feedback</a></p>',
      ],
      replyTo: 'support@throwaway-mailer.xyz',
    })
    expect(verdict.hold).toBe(true)
    expect(verdict.signals[0]).toMatchObject({
      code: 'brand-lure-link',
      brand: 'booking',
      host: 'guest-portal-review.top',
    })
  })
})

describe('lookalike hosts', () => {
  it.each([
    ['poshmark.id63835663.shop', 'poshmark'],
    ['paypal-secure.com', 'paypal'],
    ['secure-paypal.net', 'paypal'],
    ['paypa1.com', 'paypal'],
    ['www.booking.com.guest-review.top', 'booking'],
    ['booking-com-reviews.info', 'booking'],
    ['docusign.files-share.ru', 'docusign'],
    ['appleid.verify-now.top', 'apple'],
    ['apple.account-check.top', 'apple'],
    ['usps-redelivery.com', 'usps'],
    ['wellsfargo-alerts.co.uk', 'wellsfargo'],
    // The document-share brands (AGL-3447).
    ['sharepoint-files.example.top', 'microsoft'],
    ['office-365-login.top', 'microsoft'],
    ['onedrive.secure-view.top', 'microsoft'],
    ['proofpoint-encrypt.com', 'proofpoint'],
    ['secure-mimecast.net', 'mimecast'],
    ['docs-google.com', 'google'],
    ['drive.google.com.share-doc.top', 'google'],
    ['g00gle-docs.top', 'google'],
    ['dropbox-transfer.top', 'dropbox'],
    ['wetransfer-files.top', 'wetransfer'],
    ['box-com-share.top', 'boxcom'],
    ['app.box.com.file-view.top', 'boxcom'],
    ['adobe.document-share.top', 'adobe'],
    ['adobesign.doc-view.top', 'adobe'],
    ['sharefile-secure.top', 'sharefile'],
  ])('%s wears %s', (host, brand) => {
    expect(lookalikeBrandForHost(host)?.id).toBe(brand)
  })

  it.each([
    'www.paypal.com',
    'poshmark.com',
    'www.booking.com',
    'secure.booking.com',
    's3.amazonaws.com',
    'www.amazon.co.uk',
    'www.amazon.de',
    'apple.co.uk',
    'login.microsoftonline.com',
    'apple-orchard-farm.com',
    'amazonrainforesttours.com',
    'bookingengine.hotelsoft.com',
    'booking.harborviewhotel.com',
    'myoffice.com.au',
    // The document-share brands' own hosts, and the businesses that share a
    // word with one (AGL-3447).
    'contoso.sharepoint.com',
    'docs.google.com',
    'www.google.co.uk',
    'fonts.googleapis.com',
    'www.google-analytics.com',
    'www.googletagmanager.com',
    'www.dropbox.com',
    'dl.dropboxusercontent.com',
    'app.box.com',
    'acme.ent.box.com',
    'urldefense.com',
    'acme.sharefile.com',
    'we.tl',
    'use.typekit.net',
    'adobe-rose-inn.com',
    'adobehomes.com',
    'lunchbox.com',
    'thebox-gym.com',
    'outlook-advisors.com',
    'proof-point-coaching.com',
  ])('%s is not a lookalike', (host) => {
    expect(lookalikeBrandForHost(host)).toBeNull()
  })

  it('finds the real host behind a userinfo disguise', () => {
    expect(linkHostsIn('https://paypal.com@evil.top/login')).toEqual(
      expect.arrayContaining(['evil.top', 'paypal.com']),
    )
    // The disguise alone is paypal's own domain, so it is the SHAPE that
    // holds here — which is what the next case pins.
    expect(
      screenOutboundEmail({ bodies: ['https://paypal.com.evil.top@x.top/'] }).hold,
    ).toBe(true)
  })

  it('reads a link hidden behind HTML entities', () => {
    expect(linkHostsIn('https://paypal&#45;secure&#46;com/x')).toEqual(['paypal-secure.com'])
  })

  it('reads links out of a JSON-serialized design', () => {
    const design = JSON.stringify({
      nodes: { a: { props: { html: '<a href="https://netflix-billing.help/u">Update</a>' } } },
    })
    expect(screenOutboundEmail({ bodies: [design] }).signals[0]).toMatchObject({
      code: 'lookalike-link',
      brand: 'netflix',
    })
  })

  it('ignores a URL that is still a merge tag', () => {
    expect(linkHostsIn('https://{{site.host}}/offer')).toEqual([])
  })

  it('holds a lookalike reply address', () => {
    expect(
      screenOutboundEmail({ subject: 'Hello', replyTo: 'help@paypal-resolution.com' }).hold,
    ).toBe(true)
  })
})

describe('a brand in the sender name', () => {
  it('holds mail that says it is from PayPal', () => {
    const verdict = screenOutboundEmail({ fromName: 'PayPal Support', subject: 'Hello', ...OWN })
    expect(verdict.signals).toEqual([
      { code: 'brand-sender', brand: 'paypal', fromName: 'PayPal Support' },
    ])
  })

  it('lets a workspace send under its own name', () => {
    expect(
      screenOutboundEmail({
        fromName: 'Wells Fargo Advisors — Dana Reed',
        ownNames: ['Wells Fargo Advisors Dana Reed'],
      }).hold,
    ).toBe(false)
  })

  it('does not read the fruit as the company', () => {
    expect(screenOutboundEmail({ fromName: 'Apple Valley Bakery' }).hold).toBe(false)
  })
})

describe('ordinary mail from a young workspace passes', () => {
  it('a hotel that mentions Booking.com and links to it', () => {
    expect(
      screenOutboundEmail({
        subject: 'Your stay at Harbor View',
        bodies: [
          'Thanks for staying! If you booked through Booking.com, leave us a ' +
            'guest review there: https://www.booking.com/hotel/us/harbor-view.html ' +
            'or on Google: https://g.page/harborview/review',
        ],
        ...OWN,
      }).hold,
    ).toBe(false)
  })

  it('a shop that sells on Amazon and links to its own site', () => {
    expect(
      screenOutboundEmail({
        subject: 'New arrivals',
        bodies: [
          'Our candles are now on Amazon too! Sign in to your account to see ' +
            'member pricing: https://harborviewhotel.com/account',
        ],
        ...OWN,
      }).hold,
    ).toBe(false)
  })

  it('a newsletter that names a brand and links elsewhere, with no lure', () => {
    expect(
      screenOutboundEmail({
        subject: 'Five tools we love',
        bodies: [
          'We run our bookings on DocuSign and Microsoft 365. Read more on our ' +
            'partner blog https://smallbiz-weekly.com/tools',
        ],
        ...OWN,
      }).hold,
    ).toBe(false)
  })

  it('a lure-shaped sentence with no brand in it', () => {
    expect(
      screenOutboundEmail({
        subject: 'Action needed',
        bodies: ['Please verify your email to finish signing up: https://forms.example-crm.com/v/1'],
        ...OWN,
      }).hold,
    ).toBe(false)
  })

  it('a link to a NEIGHBOR site on the apex is somewhere else, not the workspace', () => {
    // Ownership is by host, never by the shared apex's registrable domain.
    const verdict = screenOutboundEmail({
      subject: 'Guest complaint',
      bodies: [
        'A guest complaint was filed on Booking.com: https://other-site.aglyn.app/view',
      ],
      ...OWN,
    })
    expect(verdict.signals[0]).toMatchObject({
      code: 'brand-lure-link',
      host: 'other-site.aglyn.app',
    })
  })
})

describe('document-share mail (AGL-3447)', () => {
  const brandNamed = (text: string) =>
    PHISHING_SCREEN_BRANDS.filter((brand) => brand.mention.test(text)).map((brand) => brand.id)

  it('holds a Proofpoint "encrypted message" lure that links elsewhere', () => {
    const verdict = screenOutboundEmail({
      subject: 'You have received an encrypted message',
      bodies: [
        'Proofpoint Encryption: a secure document was shared with you. ' +
          'Continue to document: https://temps-juenes.com/',
      ],
      ...OWN,
    })
    expect(verdict.signals).toEqual([
      {
        code: 'brand-lure-link',
        brand: 'proofpoint',
        lure: 'secure document',
        host: 'temps-juenes.com',
      },
    ])
  })

  it.each([
    ['Shared a file with you on SharePoint', 'microsoft'],
    ['Your Outlook Web App mailbox is full', 'microsoft'],
    ['Open it in Google Drive', 'google'],
    ['Sent with WeTransfer', 'wetransfer'],
    ['Adobe Acrobat Sign: please sign', 'adobe'],
    ['Files on box.com', 'boxcom'],
    ['Mimecast secure message', 'mimecast'],
    ['Share File portal', 'sharefile'],
  ])('reads %s as naming %s', (text, brand) => {
    expect(brandNamed(text)).toContain(brand)
  })

  it.each([
    'Our 2026 market outlook',
    'Leave payments in the drop box by the office door',
    'We transfer your files to the new server overnight',
    'A key proof point for investors',
    'Order the lunch box special',
    'Tour our adobe homes in Santa Fe',
    'Find us on Google',
    'Google Maps directions',
  ])('does not read "%s" as naming a document-share brand', (text) => {
    expect(brandNamed(text)).toEqual([])
  })

  it('lets a firm mail its clients about its own document portal', () => {
    expect(
      screenOutboundEmail({
        subject: 'Your documents are ready for review',
        bodies: [
          'Hello, your engagement letter is in our secure document portal. We use Microsoft 365 ' +
            'and Adobe Acrobat Sign: https://portal.harborviewhotel.com/docs',
        ],
        ...OWN,
      }).hold,
    ).toBe(false)
  })
})

/**
 * The 2026-10-01 "Google Workspace — Password Expired Notification" (AGL-3453),
 * trimmed: every letter of the brand and the lure split by a tag, two
 * buttons through a real click-tracker with the recipient's address as the
 * fragment, a `<head>` of its own, and a hundred and fifty empty paragraphs
 * before a pasted, unrelated thread. The recipient is `victim@example.com`.
 */
const split = (words: string) =>
  [...words].map((letter) => (letter === ' ' ? ' ' : `${letter}<SPAN class=victim@example.com>`)).join('')
const TRACKER = 'https://links.notification.intuit.com/ss/c/u001.AbCdEf123'
const PASSWORD_EXPIRED_HTML = [
  '<html><head><style>p{margin:0}</style><title>Notice</title></head><body>',
  `<p><b>${split('Google Workspace')}</b></p>`,
  `<h2>${split('Password Expired Notification')}</h2>`,
  `<p>${split('Your password expires today.')} ${split('To keep using your account, choose an option below.')}</p>`,
  `<a href="${TRACKER}/h1/Aa1#victim@example.com">${split('Keep Your Active Password')}</a>`,
  `<a href="${TRACKER}/h1/Bb2#victim@example.com">${split('Change Password Settings')}</a>`,
  '<p>&nbsp;</p>'.repeat(150),
  '<blockquote>On Tue, the club secretary wrote: Training moves to Saturday at 9, ',
  'bring the signed forms and the kit order.</blockquote>',
  '</body></html>',
].join('\n')

describe('what a reader sees, not the raw HTML (AGL-3453)', () => {
  it('rejoins a word a kit split letter by letter with tags', () => {
    expect(visibleTextOf(split('Google Workspace'))).toBe('Google Workspace')
    expect(visibleTextOf(`P<SPAN class=a>a<SPAN class=a>s<span>s</span>word E<i>x</i>pired`)).toBe(
      'Password Expired',
    )
  })

  it('drops what is never shown, comments and invisible characters, and decodes entities', () => {
    expect(
      visibleTextOf(
        '<head><title>PayPal</title></head><style>.a{}</style><script>var x="verify your account"</script>' +
          'Go<!-- x -->og\u200ble&nbsp;Docs &amp; Drive',
      ),
    ).toBe('Google Docs & Drive')
  })

  it('keeps two words in two paragraphs apart in its second reading', () => {
    expect(visibleTextOf('<p>Your password</p><p>expires today</p>')).toContain('Your password expires today')
  })

  it('reads a body with a million unclosed tags in linear time', () => {
    const started = Date.now()
    for (const body of [
      '<style'.repeat(200_000),
      `${'<style>'.repeat(100_000)}x`,
      `${'<head>'.repeat(100_000)}<body>x`,
      '<a'.repeat(500_000),
      '<!--'.repeat(250_000),
    ]) {
      visibleTextOf(body)
    }
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('HOLDS the split-letter Google Workspace password email, for every workspace', () => {
    const verdict = screenOutboundEmail({
      subject: 'Google Workspace — Password Expired Notification',
      fromName: 'Regional Football Association',
      fromAddress: 'notices@regional-football.example',
      bodies: [PASSWORD_EXPIRED_HTML],
      ...OWN,
    })
    expect(verdict.signals).toEqual([
      {
        code: 'brand-lure-link',
        brand: 'google',
        lure: 'Password Expire',
        host: 'links.notification.intuit.com',
      },
      {
        code: 'recipient-prefill-link',
        host: 'links.notification.intuit.com',
        lure: 'Password Expire',
        place: 'fragment',
      },
    ])
    // The prefilled fragment is STRONG: it holds an established workspace's
    // mail too, and mail that says it is owed.
    expect(signalsThatHold(verdict.signals, { ageDays: 2 })).toHaveLength(2)
    expect(signalsThatHold(verdict.signals, { ageDays: 900, owed: true })).toEqual([verdict.signals[1]])
  })

  it('still holds it with the brand split from the subject too, read from the body alone', () => {
    const verdict = screenOutboundEmail({ subject: 'Notice', bodies: [PASSWORD_EXPIRED_HTML], ...OWN })
    expect(verdict.signals.map((signal) => signal.code)).toEqual(['brand-lure-link', 'recipient-prefill-link'])
  })

  it('reads an address the kit base64-encoded into the fragment', () => {
    const verdict = screenOutboundEmail({
      subject: 'Your mailbox storage is full',
      bodies: [`Keep your messages: https://box-relay.example.top/m#${btoa('victim@example.com')}`],
      ...OWN,
    })
    expect(verdict.signals).toContainEqual(
      expect.objectContaining({ code: 'recipient-prefill-link', place: 'fragment', lure: 'mailbox storage is full' }),
    )
  })

  it.each([
    ['Keep your active password', 'Keep your active password'],
    ['Change password settings', 'Change password settings'],
    ['Your mailbox is almost full', 'mailbox is almost full'],
    ['Your account will be deactivated tonight', 'account will be deactivated'],
    ['Your password has expired', 'password has expire'],
  ])('reads "%s" as an account lure', (text, lure) => {
    const verdict = screenOutboundEmail({
      subject: text,
      bodies: ['Act now: https://relay.example.top/x#victim@example.com'],
      ...OWN,
    })
    expect(verdict.signals).toContainEqual(expect.objectContaining({ code: 'recipient-prefill-link', lure }))
  })
})

describe('a link that carries the reader’s address, where it is ordinary (AGL-3453)', () => {
  it('lets a workspace mail its own user a password reset on its own domain', () => {
    const verdict = screenOutboundEmail({
      subject: 'Your password expires today',
      fromName: 'Harbor View Hotel',
      fromAddress: 'no-reply@harborviewhotel.com',
      bodies: [
        '<p>Hi Dana, your password expires today. Change password settings here:</p>' +
          '<a href="https://www.harborviewhotel.com/account/password?email=victim%40example.com#victim@example.com">Reset password</a>',
      ],
      ...OWN,
    })
    expect(verdict.signals).toEqual([])
    expect(verdict.hold).toBe(false)
  })

  it('reads an address in a query, or in a hash route, as SOFT: a SaaS login link does it', () => {
    for (const href of [
      'https://app.example-saas.io/login?email=victim%40example.com',
      'https://app.example-saas.io/#/login?email=victim@example.com',
    ]) {
      const verdict = screenOutboundEmail({
        subject: 'Your account will be suspended',
        bodies: [`Update your billing to keep it: ${href}`],
        ...OWN,
      })
      expect(verdict.signals).toContainEqual(
        expect.objectContaining({ code: 'recipient-prefill-link', place: 'parameter' }),
      )
      expect(signalsThatHold(verdict.signals, { ageDays: 400 })).toEqual([])
    }
  })

  it('never counts the workspace’s own address in a link, or a link with no account lure', () => {
    expect(
      screenOutboundEmail({
        subject: 'Your account will be suspended',
        bodies: ['Questions? https://forms.example-crm.com/ask?reply=hello@harborviewhotel.com'],
        ...OWN,
      }).signals,
    ).toEqual([])
    expect(
      screenOutboundEmail({
        subject: 'Our new menu',
        bodies: ['Book a table: https://tables.example.net/r#victim@example.com'],
        ...OWN,
      }).signals,
    ).toEqual([])
  })
})

describe('the staff wording', () => {
  it('describes each signal in a sentence', () => {
    const [line] = describePhishingScreenSignals([
      { code: 'lookalike-link', brand: 'poshmark', host: 'poshmark.id63835663.shop' },
    ])
    expect(line).toContain('poshmark.id63835663.shop')
    expect(line).toContain('Poshmark')
  })

  it('names the page-wide, off-site and redirect signals (AGL-3447)', () => {
    expect(
      describePhishingScreenSignals([
        { code: 'brand-lure-page', brand: 'proofpoint', lure: 'Secure Document', host: 'temps-juenes.com' },
        {
          code: 'offsite-action-page',
          action: 'Continue to Document',
          lure: 'Secure Document',
          host: 'temps-juenes.com',
        },
        { code: 'offsite-redirect', source: '/secure-document', lure: 'secure document', host: 'temps-juenes.com' },
      ]),
    ).toEqual([
      'Names Proofpoint on a page that asks visitors to act ("Secure Document") and links to temps-juenes.com, and this workspace is not Proofpoint.',
      'Its call to action ("Continue to Document") sends visitors off the site to temps-juenes.com, on a page that reads "Secure Document".',
      'Redirects /secure-document, a path that reads "secure document", off the site to temps-juenes.com.',
    ])
  })
})

describe('registrableDomain', () => {
  it('keeps a two-label suffix whole', () => {
    expect(registrableDomain('a.b.evil.co.uk')).toBe('evil.co.uk')
    expect(registrableDomain('poshmark.id63835663.shop')).toBe('id63835663.shop')
  })
})

describe('the tiers (every surface)', () => {
  const lookalike = { code: 'lookalike-link', brand: 'poshmark', host: 'poshmark.id63835663.shop' }
  const credential = { code: 'credential-field', field: 'password', label: 'Password' }
  const sender = { code: 'brand-sender', brand: 'paypal', fromName: 'PayPal' }
  const lure = { code: 'brand-lure-link', brand: 'booking', lure: 'guest complaint', host: 'x.top' }
  const page = { code: 'brand-action-page', brand: 'docusign', action: 'Review file' }

  it('a lookalike and a credential field hold for every workspace, of any age', () => {
    for (const ageDays of [0, 13, 14, 400, null]) {
      expect(signalsThatHold([lookalike, credential, sender], { ageDays })).toEqual(
        ageDays !== null && ageDays < OUTBOUND_REVIEW_YOUNG_DAYS
          ? [lookalike, credential, sender]
          : [lookalike, credential],
      )
    }
  })

  it('the soft rules hold only for a workspace in its first fortnight', () => {
    expect(signalsThatHold([sender, lure], { ageDays: 13 })).toHaveLength(2)
    expect(signalsThatHold([sender, lure], { ageDays: 14 })).toEqual([])
    // Unreadable creation date: an existing customer.
    expect(signalsThatHold([sender, lure], { ageDays: null })).toEqual([])
  })

  it('a brand named on a page never holds, for a workspace of any age', () => {
    const pageWide = { code: 'brand-lure-page', brand: 'aglyn', lure: 'verify your identity', host: 'www.edpb.europa.eu' }
    for (const ageDays of [0, 6, 13, 14, 400, null]) {
      expect(signalsThatHold([page, pageWide], { ageDays })).toEqual([])
      expect(signalsThatHold([page, pageWide, credential], { ageDays })).toEqual([credential])
    }
  })

  it('the soft rules never hold mail the recipient is owed; a lookalike still does', () => {
    expect(signalsThatHold([sender, lure, lookalike], { ageDays: 1, owed: true })).toEqual([lookalike])
  })

  it('names the tier of every signal code', () => {
    expect(phishingSignalTier(lookalike)).toBe('strong')
    expect(phishingSignalTier(credential)).toBe('strong')
    expect(phishingSignalTier(sender)).toBe('soft')
    expect(phishingSignalTier(lure)).toBe('soft')
    expect(phishingSignalTier(page)).toBe('soft')
    // The page-wide, off-site and redirect rules (AGL-3447): young only.
    for (const code of ['brand-lure-page', 'offsite-action-page', 'offsite-redirect']) {
      expect(phishingSignalTier({ code, host: 'temps-juenes.com' })).toBe('soft')
    }
    // A prefilled sign-in (AGL-3453): the whole fragment is strong, a
    // parameter soft.
    expect(phishingSignalTier({ code: 'recipient-prefill-link', host: 'x.top', place: 'fragment' })).toBe('strong')
    expect(phishingSignalTier({ code: 'recipient-prefill-link', host: 'x.top', place: 'parameter' })).toBe('soft')
  })
})

describe('a subdomain that wears a brand', () => {
  it.each([
    ['poshmark', 'poshmark'],
    ['paypal-secure', 'paypal'],
    ['secure-paypal', 'paypal'],
    ['paypa1', 'paypal'],
    ['booking-review', 'booking'],
    ['booking-com', 'booking'],
    ['appleid', 'apple'],
    ['apple-support', 'apple'],
    ['amazon-account', 'amazon'],
    ['docusign-files', 'docusign'],
    ['wellsfargo', 'wellsfargo'],
    ['poshmark-2', 'poshmark'],
    ['proofpoint', 'proofpoint'],
    ['sharepoint-login', 'microsoft'],
    ['google-docs', 'google'],
    ['dropbox-share', 'dropbox'],
    ['wetransfer', 'wetransfer'],
    ['adobe', 'adobe'],
    ['adobe-support', 'adobe'],
    ['boxcom-files', 'boxcom'],
    ['mimecast-secure', 'mimecast'],
  ])('%s is refused as %s', (label, brand) => {
    expect(brandForSubdomainLabel(label)?.id).toBe(brand)
  })

  it.each([
    'apple-pie-co',
    'tanyas-booking',
    'booking',
    'harborview',
    'propertyhelper',
    'amazonia-tours',
    'dhlfan',
    'my-id-photos',
    // A common word one of the document-share brands also uses (AGL-3447).
    'lunch-box-orders',
    'tool-box-support',
    'adobe-rose-inn',
    'proof-point-coaching',
    'market-outlook',
    'drop-box-laundry',
    'we-transfer-movers',
    'share-files-studio',
  ])('%s is an ordinary name', (label) => {
    expect(brandForSubdomainLabel(label)).toBeNull()
  })
})

describe('the From address is read like a link (AGL-3362)', () => {
  it('holds mail FROM a lookalike domain, for any workspace', () => {
    const verdict = screenOutboundEmail({
      subject: 'Your account',
      fromAddress: 'support@paypa1.com',
      bodies: ['Hello.'],
      ...OWN,
    })
    expect(verdict.signals).toEqual([
      { code: 'lookalike-link', brand: 'paypal', host: 'paypa1.com' },
    ])
    expect(signalsThatHold(verdict.signals, { ageDays: 900, owed: true })).toHaveLength(1)
  })

  it('does not hold mail from the workspace’s own or a brand’s real domain', () => {
    for (const fromAddress of ['hello@harborviewhotel.com', 'service@paypal.com', 'hi@mail.acme.co.uk']) {
      expect(screenOutboundEmail({ subject: 'Hi', fromAddress, bodies: ['Hello.'], ...OWN }).hold).toBe(false)
    }
  })
})

describe('the platform is a brand too (AGL-3365)', () => {
  it('reads a host that wears the platform name as a lookalike', () => {
    expect(lookalikeBrandForHost('aglyn-billing.com')?.id).toBe('aglyn')
    expect(lookalikeBrandForHost('secure-aglyn.net')?.id).toBe('aglyn')
    expect(lookalikeBrandForHost('aglyn.com.account-review.top')?.id).toBe('aglyn')
    expect(lookalikeBrandForHost('agiyn.com')).toBeNull()
  })

  it("never reads the platform's own domains, or a site on its tenant apex, as one", () => {
    expect(lookalikeBrandForHost('app.aglyn.com')).toBeNull()
    expect(lookalikeBrandForHost('mail.aglyn.io')).toBeNull()
    expect(lookalikeBrandForHost('harborview.aglyn.app')).toBeNull()
    // Another brand's disguise on the apex is still that brand's.
    expect(lookalikeBrandForHost('paypal.aglyn.app')?.id).toBe('paypal')
  })

  it('still counts a neighbor site on the tenant apex as elsewhere for a lure', () => {
    const verdict = screenOutboundEmail({
      subject: 'Your Aglyn account is on hold',
      bodies: ['Verify your account now: https://other-site.aglyn.app/verify'],
      ...OWN,
    })
    expect(verdict.signals).toContainEqual(
      expect.objectContaining({ code: 'brand-lure-link', brand: 'aglyn', host: 'other-site.aglyn.app' }),
    )
  })

  it('holds mail sent as the platform from a workspace that is not it', () => {
    const verdict = screenOutboundEmail({
      subject: 'Action required',
      fromName: 'Aglyn Support',
      bodies: ['Hello'],
      ...OWN,
    })
    expect(verdict.signals).toContainEqual(
      expect.objectContaining({ code: 'brand-sender', brand: 'aglyn' }),
    )
  })

  it("lets the platform's own workspace, and a site that says what built it, pass", () => {
    expect(
      screenOutboundEmail({
        subject: 'Verify your account',
        fromName: 'Aglyn',
        bodies: ['Sign in: https://app.aglyn.com/verify'],
        ownNames: ['Aglyn'],
        ownDomains: ['aglyn.com'],
      }).hold,
    ).toBe(false)
    expect(
      screenOutboundEmail({
        subject: 'Our new menu',
        bodies: ['Built with Aglyn. See it: https://harborview.aglyn.app/menu'],
        ...OWN,
      }).hold,
    ).toBe(false)
  })

  it('reads a NAME that speaks for a brand, and passes one that only mentions it', () => {
    expect(brandClaimedByName('PayPal Support')?.id).toBe('paypal')
    expect(brandClaimedByName('Official Aglyn Plugins')?.id).toBe('aglyn')
    expect(brandClaimedByName('Checkout for PayPal')).toBeNull()
    expect(brandClaimedByName('Team Northwind')).toBeNull()
    expect(brandClaimedByName('Apple Orchard Support Co')).toBeNull()
  })

  it('refuses a subdomain that wears the platform name', () => {
    expect(brandForSubdomainLabel('aglyn')?.id).toBe('aglyn')
    expect(brandForSubdomainLabel('aglyn-support')?.id).toBe('aglyn')
    expect(brandForSubdomainLabel('harborview')).toBeNull()
  })
})

describe('a lookalike on a vendor account subdomain (2026-09-28 aglyn.com outage)', () => {
  it('is SOFT: `aglyn.zendesk.com` holds only a young workspace, never an established one', () => {
    const vendor = { code: 'lookalike-link', brand: 'aglyn', host: 'aglyn.zendesk.com' }
    expect(phishingSignalTier(vendor)).toBe('soft')
    expect(signalsThatHold([vendor], { ageDays: 80 })).toEqual([])
    expect(signalsThatHold([vendor], { ageDays: 2 })).toEqual([vendor])
  })

  it('stays STRONG on any other host: `poshmark.id63835663.shop` holds everyone', () => {
    const lure = { code: 'lookalike-link', brand: 'poshmark', host: 'poshmark.id63835663.shop' }
    expect(phishingSignalTier(lure)).toBe('strong')
    expect(signalsThatHold([lure], { ageDays: 400 })).toEqual([lure])
  })
})

describe('a brandless marketplace lure behind a shortener (AGL-4270)', () => {
  // The 2026-12-01 message, as sent: no brand, no prefilled address, and the
  // kit's host behind a public shortener.
  const LURE =
    "Hello, Thank you for joining our marketplace community! We're pleased to welcome you as a seller. " +
    "Your registration has been received, and there's just one final step before your seller account is ready to use. " +
    'To continue with the setup, visit the official seller registration page: https://vo.la/SeaKAke ' +
    "Once your setup is complete, you'll be able to access your seller dashboard and start getting your store ready. " +
    'Kind regards, The Marketplace Team'
  const YOUNG_SHOP = {
    ownNames: ['Northwind Goods', 'northwind'],
    ownDomains: ['northwind.aglyn.app', 'northwindgoods.com'],
  }

  it('holds the incident’s message for a young workspace, on both brandless shapes', () => {
    const verdict = screenOutboundEmail({ subject: '12321', bodies: [LURE], ...YOUNG_SHOP })
    expect(verdict.hold).toBe(true)
    expect(verdict.signals.map((signal) => signal.code)).toEqual([
      'shortener-account-link',
      'platform-lure-link',
    ])
    expect(verdict.signals[0]).toMatchObject({ code: 'shortener-account-link', host: 'vo.la' })
    expect(verdict.signals[1]).toMatchObject({
      code: 'platform-lure-link',
      claim: 'our marketplace community',
      host: 'vo.la',
    })
    expect(signalsThatHold(verdict.signals, { ageDays: 3 })).toHaveLength(2)
  })

  it('is soft: an established workspace and owed mail are not held by it', () => {
    const verdict = screenOutboundEmail({ subject: '12321', bodies: [LURE], ...YOUNG_SHOP })
    for (const signal of verdict.signals) expect(phishingSignalTier(signal)).toBe('soft')
    expect(signalsThatHold(verdict.signals, { ageDays: 400 })).toEqual([])
    expect(signalsThatHold(verdict.signals, { ageDays: 3, owed: true })).toEqual([])
  })

  it('reads where the shortener lands, when the send path resolved it', () => {
    const verdict = screenOutboundEmail({
      subject: '12321',
      bodies: [LURE],
      ...YOUNG_SHOP,
      resolvedLinks: { 'https://vo.la/SeaKAke': 'https://activitystatus-check7.com/seller/' },
    })
    expect(verdict.signals).toContainEqual(
      expect.objectContaining({
        code: 'shortener-account-link',
        host: 'vo.la',
        target: 'activitystatus-check7.com',
      }),
    )
    expect(verdict.signals).toContainEqual(
      expect.objectContaining({ code: 'platform-lure-link', host: 'activitystatus-check7.com' }),
    )
  })

  it('holds a shortener that lands on a lookalike for EVERY workspace', () => {
    const verdict = screenOutboundEmail({
      subject: 'Your order',
      bodies: ['Track it here: https://bit.ly/3xYz'],
      ...YOUNG_SHOP,
      resolvedLinks: { 'https://bit.ly/3xYz': 'https://paypal-secure-check.com/login' },
    })
    expect(verdict.signals).toContainEqual({
      code: 'lookalike-link',
      brand: 'paypal',
      host: 'paypal-secure-check.com',
    })
    expect(signalsThatHold(verdict.signals, { ageDays: 900 })).toHaveLength(1)
  })

  it('holds the platform lure without a shortener, when its link leaves the site', () => {
    const verdict = screenOutboundEmail({
      subject: 'Welcome',
      bodies: [LURE.replace('https://vo.la/SeaKAke', 'https://activitystatus-check7.com/register')],
      ...YOUNG_SHOP,
    })
    expect(verdict.signals.map((signal) => signal.code)).toEqual(['platform-lure-link'])
  })

  it('holds a shortened link beside account wording alone', () => {
    const verdict = screenOutboundEmail({
      subject: 'Action needed',
      bodies: ['Please verify your account within 24 hours: https://bit.ly/4abcd'],
      ...YOUNG_SHOP,
    })
    expect(verdict.signals.map((signal) => signal.code)).toContain('shortener-account-link')
  })

  it('passes a real marketplace’s seller invite that links to its own site', () => {
    const verdict = screenOutboundEmail({
      subject: 'Sell with us',
      bodies: [
        'Thank you for joining our marketplace community! We would love to welcome you as a seller. ' +
          'Complete your seller registration and access your seller dashboard here: ' +
          'https://northwindgoods.com/sell/register — Kind regards, The Marketplace Team. ' +
          'Follow us on https://instagram.com/northwindgoods',
      ],
      ...YOUNG_SHOP,
    })
    expect(verdict).toEqual({ hold: false, signals: [] })
  })

  it('passes a newsletter with a shortened link to a sale and no account wording', () => {
    const verdict = screenOutboundEmail({
      subject: 'Winter sale starts today',
      bodies: [
        'Our winter sale is on: 30% off every candle through Sunday. Shop now: https://bit.ly/winter-candles ' +
          'Thanks for being part of our community! — The Northwind team',
      ],
      ...YOUNG_SHOP,
    })
    expect(verdict).toEqual({ hold: false, signals: [] })
  })

  it('knows a public shortener from a brand’s own short domain', () => {
    expect(isPublicUrlShortenerHost('vo.la')).toBe(true)
    expect(isPublicUrlShortenerHost('www.bit.ly')).toBe(true)
    expect(isPublicUrlShortenerHost('amzn.to')).toBe(false)
    expect(isPublicUrlShortenerHost('northwindgoods.com')).toBe(false)
  })

  it('describes both signals for staff', () => {
    const verdict = screenOutboundEmail({
      subject: '12321',
      bodies: [LURE],
      ...YOUNG_SHOP,
      resolvedLinks: { 'https://vo.la/SeaKAke': 'https://activitystatus-check7.com/' },
    })
    const lines = describePhishingScreenSignals(verdict.signals)
    expect(lines[0]).toContain('vo.la, which lands on activitystatus-check7.com')
    expect(lines[1]).toContain('unnamed marketplace or platform')
  })
})
