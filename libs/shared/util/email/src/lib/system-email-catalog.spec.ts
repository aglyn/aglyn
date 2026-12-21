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

import { DOMAIN_EMAIL_KEYS } from './domain-emails'
import { POS_HARDWARE_EMAIL_KEYS } from './pos-hardware-emails'
import { POS_CELLULAR_EMAIL_KEYS } from './pos-cellular-emails'
import { RISK_NOTICE_SYSTEM_EMAIL_TEMPLATES } from './risk-notice-emails'
import { EMAIL_NODE_ROOT_ID, renderEmailHtml } from './email-render'
import {
  SYSTEM_EMAIL_TEMPLATES,
  buildDefaultEmailNodeMap,
  getSystemEmailTemplate,
  isSystemEmailEditable,
} from './system-email-catalog'

describe('SYSTEM_EMAIL_TEMPLATES', () => {
  it('has unique keys', () => {
    const keys = SYSTEM_EMAIL_TEMPLATES.map((entry) => entry.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('uses storage-safe keys, since they are Firestore document ids', () => {
    for (const entry of SYSTEM_EMAIL_TEMPLATES) {
      expect(entry.key).toMatch(/^[a-z][a-z0-9-]*$/)
    }
  })

  it('gives every entry the fields the staff list renders', () => {
    for (const entry of SYSTEM_EMAIL_TEMPLATES) {
      expect(entry.name.length).toBeGreaterThan(0)
      expect(entry.description.length).toBeGreaterThan(0)
      expect(entry.defaultSubject.length).toBeGreaterThan(0)
      expect(entry.source.length).toBeGreaterThan(0)
    }
  })

  it('declares unique, brace-free merge tokens with samples', () => {
    for (const entry of SYSTEM_EMAIL_TEMPLATES) {
      const names = entry.mergeTokens.map((token) => token.name)
      expect(new Set(names).size).toBe(names.length)
      for (const token of entry.mergeTokens) {
        // Templates write `{{token}}`; the registry stores the bare name.
        expect(token.name).not.toMatch(/[{}]/)
        expect(token.sample.length).toBeGreaterThan(0)
      }
    }
  })

  it('only references tokens it declares in the default subject', () => {
    for (const entry of SYSTEM_EMAIL_TEMPLATES) {
      const used = [...entry.defaultSubject.matchAll(/\{\{([^}]+)\}\}/g)].map(
        (match) => match[1].trim(),
      )
      const declared = new Set(entry.mergeTokens.map((token) => token.name))
      for (const token of used) {
        expect(declared.has(token)).toBe(true)
      }
    }
  })

  describe('defaultBody (AGL-764)', () => {
    it('gives every editable template a non-empty starting body', () => {
      // The editor seeds the first version from this; without it staff start
      // from a blank placeholder instead of the email the product sends.
      for (const entry of SYSTEM_EMAIL_TEMPLATES) {
        if (!isSystemEmailEditable(entry)) continue
        expect(entry.defaultBody?.length ?? 0).toBeGreaterThan(0)
      }
    })

    it('only references tokens it declares, across every default block', () => {
      for (const entry of SYSTEM_EMAIL_TEMPLATES) {
        const declared = new Set(entry.mergeTokens.map((token) => token.name))
        for (const block of entry.defaultBody ?? []) {
          const text =
            block.block === 'button'
              ? `${block.label} ${block.href}`
              : block.block === 'html'
                ? block.html
                : block.text
          const used = [...text.matchAll(/\{\{([^}]+)\}\}/g)].map((m) =>
            m[1].trim(),
          )
          for (const token of used) {
            // A token the template does not supply is blanked before sending
            // (AGL-750), so a typo here ships an email with a gap.
            expect(declared.has(token)).toBe(true)
          }
        }
      }
    })

    it('gives non-editable templates no body (they have no editor)', () => {
      // Firebase- and Stripe-delivered entries are sent by those services
      // from their own templates, so a defaultBody would be dead data.
      for (const entry of SYSTEM_EMAIL_TEMPLATES) {
        if (isSystemEmailEditable(entry)) continue
        expect(entry.defaultBody).toBeUndefined()
      }
    })
  })

  /**
   * The footer's reason line (AGL-3322). It is drawn under the built-in copy
   * of every email the platform sends, for every brand it is sent under, so
   * it is held to the body's rules: declared tokens only, and the product
   * named by token, never by name.
   */
  describe('footerReason (AGL-3322)', () => {
    const editable = SYSTEM_EMAIL_TEMPLATES.filter(isSystemEmailEditable)

    it('gives every Resend-delivered email a reason, and nothing else one', () => {
      // Premise: the catalog's Resend emails, all of them.
      // The 36 written out — the workspace handoff and the upgrade proposal
      // joined them in AGL-3466, the staff follow-up in AGL-3691, the weekly
      // summary's workspace and site emails in AGL-3867, the client build
      // preview in AGL-3958, the hand-off that carries a proposal and its
      // bundle link in AGL-3956, the website ownership code in AGL-3974, the
      // two emails a completed handoff sends its new and previous owner in
      // AGL-4023 — the
      // five getting-started emails (AGL-3692), one per risk notice kind plus
      // the risk digest and review acknowledgment (AGL-3368, pinned in
      // `risk-notice-catalog.spec.ts`), the eleven emails of a domain bought
      // or transferred in through the domains plugin (AGL-3962, AGL-4040,
      // `domain-emails.ts`), the
      // seven Site Care emails (AGL-3959; the eighth, to a sender the intake
      // did not recognize, retired when Site Care mail moved to the support
      // address in AGL-3997), the four Site Care project emails
      // (AGL-3970), the emails of a card reader order from the POS
      // hardware shop (AGL-4038, `pos-hardware-emails.ts`), and the two
      // notices of an unpaid month's 4G charge, the warning the day it is
      // left open and the notice that 4G was turned off (AGL-4038,
      // `pos-cellular-emails.ts`), and Apple's Tap to Pay on iPhone launch
      // email (AGL-4061, `tap-to-pay-launch-emails.ts`).
      expect(editable.length).toBe(
        36 +
          1 +
          5 +
          7 +
          4 +
          RISK_NOTICE_SYSTEM_EMAIL_TEMPLATES.length +
          Object.keys(DOMAIN_EMAIL_KEYS).length +
          Object.keys(POS_HARDWARE_EMAIL_KEYS).length +
          Object.keys(POS_CELLULAR_EMAIL_KEYS).length,
      )
      for (const entry of SYSTEM_EMAIL_TEMPLATES) {
        if (isSystemEmailEditable(entry)) {
          expect(entry.footerReason?.startsWith('You’re receiving this')).toBe(true)
        } else {
          expect(entry.footerReason).toBeUndefined()
        }
      }
    })

    it('only uses tokens the email declares', () => {
      for (const entry of editable) {
        const declared = new Set(entry.mergeTokens.map((token) => token.name))
        const used = [...entry.footerReason!.matchAll(/\{\{([^}]+)\}\}/g)].map(
          (match) => match[1].trim(),
        )
        for (const token of used) {
          // Undeclared means unsupplied, and an unsupplied token is blanked:
          // "…invited you to join  on Aglyn."
          expect(`${entry.key}: ${token}`).toBe(
            `${entry.key}: ${declared.has(token) ? token : '(undeclared)'}`,
          )
        }
      }
    })

    it('names the product by token, so a white-label or renamed sender reads as itself', () => {
      for (const entry of editable) {
        expect(entry.footerReason).toContain('{{brand.productName}}')
        expect(entry.footerReason).not.toMatch(/aglyn/i)
      }
    })
  })

  describe('delivery ownership', () => {
    it('sends the auth emails itself — nothing is left to Firebase', () => {
      // Inverted by AGL-1112. These two were the last Firebase-delivered
      // rows, and the reason the editor above them did nothing: Firebase
      // composed them from a template locked behind
      // `EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`, so the `[aglyn.io]` subject and
      // the firebaseapp.com link could not be changed by anyone.
      expect(getSystemEmailTemplate('password-reset')?.deliveredBy).toBe(
        'resend',
      )
      expect(getSystemEmailTemplate('email-verification')?.deliveredBy).toBe(
        'resend',
      )
    })

    it('has no Firebase-delivered template left at all', () => {
      // The actual claim of AGL-1112, asserted over the whole catalog rather
      // than the two rows above — adding a third would otherwise reintroduce
      // the dependency with both of those still passing.
      //
      // Through `string` on purpose. `SystemEmailDeliveredBy` no longer has a
      // `'firebase'` member, so comparing directly is a type error and the
      // type is the real guard. This one survives someone widening the union
      // back, which is the change that would need catching.
      const delivery = SYSTEM_EMAIL_TEMPLATES.map(
        (entry) => entry.deliveredBy as string,
      )
      expect(delivery).not.toContain('firebase')
      expect(new Set(delivery)).toEqual(new Set(['resend', 'stripe']))
    })

    it('gives the auth emails the merge token their copy needs', () => {
      // An editable template whose link token is missing renders a mail with
      // no way to act on it — worse than the un-editable version it replaced.
      expect(
        getSystemEmailTemplate('password-reset')?.mergeTokens.map((t) => t.name),
      ).toContain('resetUrl')
      expect(
        getSystemEmailTemplate('email-verification')?.mergeTokens.map(
          (t) => t.name,
        ),
      ).toContain('verifyUrl')
    })

    it('marks the emails Aglyn sends itself as Resend-delivered', () => {
      for (const key of ['org-invite', 'usage-summary', 'erasure-hold-alert']) {
        expect(getSystemEmailTemplate(key)?.deliveredBy).toBe('resend')
      }
    })

    it('the erasure-hold alert reports the scheduled erasure and orders no manual delete (AGL-3432)', () => {
      // The built-in copy is what staff receive whenever no design is
      // published. `run-erasures` erases the same workspaces an hour later,
      // so it must not order the erase script by hand.
      const text = JSON.stringify(getSystemEmailTemplate('erasure-hold-alert')?.defaultBody)
      expect(text).toContain('The nightly erasure job erases them at 04:00 UTC')
      expect(text).not.toContain('erase-tenant.mjs')
    })

    it('marks the billing emails as Stripe-delivered and non-editable', () => {
      // Listed for visibility only (AGL-767); Stripe owns the copy, so an
      // editor here would silently do nothing — same guard as the auth rows.
      for (const key of [
        'stripe-receipt',
        'stripe-payment-failed',
        'stripe-refund',
        'stripe-card-expiring',
        'stripe-invoice',
      ]) {
        const entry = getSystemEmailTemplate(key)
        expect(entry?.deliveredBy).toBe('stripe')
        expect(isSystemEmailEditable(entry!)).toBe(false)
      }
    })

    it('treats only Resend-delivered entries as editable', () => {
      for (const entry of SYSTEM_EMAIL_TEMPLATES) {
        expect(isSystemEmailEditable(entry)).toBe(
          entry.deliveredBy === 'resend',
        )
      }
    })
  })

  describe('buildDefaultEmailNodeMap (AGL-766)', () => {
    it('roots the map at EMAIL_NODE_ROOT_ID so the renderer finds it', () => {
      const map = buildDefaultEmailNodeMap(getSystemEmailTemplate('org-invite')!)
      expect(map[EMAIL_NODE_ROOT_ID]?.componentId).toBe('div')
      // Every node reachable from the root — no orphans, no dangling child ids.
      const seen = new Set<string>()
      const walk = (id: string) => {
        const node = map[id]
        if (!node || seen.has(id)) return
        seen.add(id)
        for (const child of node.nodes ?? []) {
          expect(map[child]).toBeTruthy()
          walk(child)
        }
      }
      walk(EMAIL_NODE_ROOT_ID)
      expect(seen.size).toBe(Object.keys(map).length)
    })

    it('renders the org-invite default to non-empty html with its tokens', () => {
      const map = buildDefaultEmailNodeMap(getSystemEmailTemplate('org-invite')!)
      const { html } = renderEmailHtml({
        nodes: map as never,
        rootId: EMAIL_NODE_ROOT_ID,
        merge: { 'org.name': 'Test Org', 'invite.role': 'editor' },
        sanitize: (value) => value,
      })
      expect(html).toContain('invited to join Test Org as editor')
      // The Sign in button block made it through too.
      expect(html.toLowerCase()).toContain('sign in')
    })

    it('heads the pass-through notices with their subject, above the body (AGL-3432)', () => {
      // These two print only what their caller wrote. With the subject as a
      // heading, a body that leans on the subject line still has its topic.
      // A notice's designed body is its lead, which the sender fills from the
      // whole text when it composed none.
      const cases = [
        ['workspace-notice', 'notice.subject', 'notice.lead'],
        ['staff-alert', 'alert.subject', 'alert.body'],
      ] as const
      for (const [key, subjectToken, bodyToken] of cases) {
        const map = buildDefaultEmailNodeMap(getSystemEmailTemplate(key)!)
        const { html } = renderEmailHtml({
          nodes: map as never,
          rootId: EMAIL_NODE_ROOT_ID,
          merge: {
            [subjectToken]: 'Northwind has used all 6 of its pages',
            [bodyToken]: 'Northwind is using 6 of the 6 pages its plan includes.',
          },
          sanitize: (value) => value,
        })
        const heading = html.indexOf('Northwind has used all 6 of its pages')
        expect(heading).toBeGreaterThanOrEqual(0)
        expect(html.indexOf('Northwind is using 6 of the 6')).toBeGreaterThan(heading)
      }
    })

    it('turns an html block into an emailHtml node that draws its token’s markup (AGL-3867)', () => {
      for (const key of ['weekly-summary', 'weekly-summary-site']) {
        const map = buildDefaultEmailNodeMap(getSystemEmailTemplate(key)!)
        const html = Object.values(map).find((node) => node.componentId === 'emailHtml')
        expect(html?.props).toEqual({ html: '{{summary.html}}' })
        const rendered = renderEmailHtml({
          nodes: map as never,
          rootId: EMAIL_NODE_ROOT_ID,
          merge: {
            'summary.title': 'Shop last week',
            'summary.period': 'Oct 5 – Oct 11, compared with the week before',
            'summary.html': '<table role="presentation"><tr><td style="color:#212121;">577 Visitors</td></tr></table>',
            'summary.buttonLabel': 'Open Shop',
            'summary.url': 'https://app.example.com/acme/hosts/shop',
          },
          sanitize: (value) => value,
        }).html
        // The heading, the drawn figures, then the button, in that order.
        const heading = rendered.indexOf('Shop last week')
        const figures = rendered.indexOf('<td style="color:#212121;">577 Visitors</td>')
        expect(heading).toBeGreaterThanOrEqual(0)
        expect(figures).toBeGreaterThan(heading)
        expect(rendered.indexOf('Open Shop')).toBeGreaterThan(figures)
      }
    })

    it('turns button blocks into emailButton nodes with the href', () => {
      const map = buildDefaultEmailNodeMap(getSystemEmailTemplate('org-invite')!)
      const button = Object.values(map).find(
        (node) => node.componentId === 'emailButton',
      )
      expect(button?.props?.href).toBe('{{signInUrl}}')
    })
  })

  describe('getSystemEmailTemplate', () => {
    it('finds a known key', () => {
      expect(getSystemEmailTemplate('org-invite')?.name).toBe(
        'Organization invite',
      )
    })

    it('returns undefined for an unknown key rather than throwing', () => {
      expect(getSystemEmailTemplate('not-a-template')).toBeUndefined()
    })
  })
})
