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
  brandInName,
  ipNetwork,
  lureWordsInName,
  screenAccount,
  throwawayIdentity,
  typosquatReadings,
  verdictFor,
  type AccountScreenInput,
} from './account-risk-screen'

const base: AccountScreenInput = {
  workspaceName: null,
  siteNames: [],
  subdomains: [],
  email: null,
  displayName: null,
  ips: [],
}

describe('the account screen (AGL-4267)', () => {
  describe('the cases it was built from', () => {
    it('holds "depop" (2026-12-02): an exact marketplace name and a throwaway-looking account', () => {
      const result = screenAccount({
        ...base,
        workspaceName: 'depop',
        siteNames: ['depop'],
        subdomains: ['depop'],
        email: 'zufendsk@example.com',
        displayName: 'makayo mist',
        ips: ['178.214.102.18'],
      })
      expect(result.verdict).toBe('hold')
      expect(result.signals.map((signal) => signal.code)).toEqual(
        expect.arrayContaining(['brand-name', 'throwaway-identity']),
      )
    })

    it('holds it on the hosting network alone when the operator lists that network', () => {
      const result = screenAccount({
        ...base,
        workspaceName: 'depop',
        subdomains: ['depop'],
        email: 'makayo.mist@example.com',
        displayName: 'Makayo Mist',
        ips: ['178.214.102.18'],
        hostingIpPrefixes: ['178.214.102.'],
      })
      expect(result.verdict).toBe('hold')
      expect(result.signals.map((signal) => signal.code)).toContain('hosting-ip')
    })

    it('holds "vlnted" (2026-11-16): a Vinted typosquat with l for i', () => {
      const result = screenAccount({
        ...base,
        workspaceName: 'vlnted',
        subdomains: ['vlnted'],
        email: 'dmdndn77@example.com',
        displayName: 'adsdas dasds',
        ips: ['2.27.243.42'],
      })
      expect(result.verdict).toBe('hold')
      expect(result.signals.map((signal) => signal.code)).toContain('brand-typosquat')
    })

    it('holds any account that signs in from a known-bad address, whatever it is called', () => {
      const result = screenAccount({
        ...base,
        workspaceName: 'Sunrise Bakery',
        email: 'jane.baker@example.com',
        displayName: 'Jane Baker',
        ips: ['185.195.232.213'],
        knownBadIpPrefixes: ['185.195.232.213'],
      })
      expect(result.verdict).toBe('hold')
      expect(result.signals[0]?.code).toBe('known-bad-ip')
    })

    it('holds one that signs in from the network of a banned account', () => {
      const result = screenAccount({
        ...base,
        workspaceName: 'Seins',
        email: 'seins@example.com',
        displayName: 'Seins',
        ips: ['185.195.232.99'],
        bannedNetworks: new Set(['185.195.232']),
      })
      expect(result.verdict).toBe('hold')
      expect(result.signals[0]?.code).toBe('banned-network')
    })
  })

  describe('what it leaves alone', () => {
    it('clears an ordinary new business', () => {
      expect(
        screenAccount({
          ...base,
          workspaceName: 'Heal All Massage',
          siteNames: ['Heal All Massage'],
          subdomains: ['heal-all-massage'],
          email: 'healallmassage@example.com',
          displayName: 'Dana Heal',
          ips: ['73.12.40.8'],
        }).verdict,
      ).toBe('clear')
    })

    it('never reads an ordinary word brand into a longer name: "Apple Pie Bakery" is not Apple', () => {
      expect(brandInName('Apple Pie Bakery')).toBeNull()
      expect(brandInName('Amazon Rainforest Tours')).toBeNull()
    })

    it('only flags a name that mentions a marketplace for review, never a hold, without a second sign', () => {
      const result = screenAccount({
        ...base,
        workspaceName: 'Vintage finds — also on Etsy',
        email: 'jane.finds@example.com',
        displayName: 'Jane Finds',
      })
      expect(result.signals.map((signal) => signal.code)).toEqual(['brand-mention'])
      expect(result.verdict).toBe('clear')
    })

    it('reviews, and does not hold, a bare brand name with nothing else against it', () => {
      expect(
        screenAccount({ ...base, workspaceName: 'Depop', email: 'depop.fan@example.com', displayName: 'Depop Fan' })
          .verdict,
      ).toBe('review')
    })

    it('leaves the brand to the workspace that owns it', () => {
      expect(brandInName('Etsy', ['etsy'])).toBeNull()
    })

    it('never judges the platform brand here: the subdomain rules already refuse it', () => {
      expect(brandInName('aglyn')).toBeNull()
    })
  })

  describe('the pieces', () => {
    it('reads typosquats back to the word they imitate', () => {
      expect(typosquatReadings('vlnted')).toContain('vinted')
      expect(typosquatReadings('paypa1')).toContain('paypal')
      expect(typosquatReadings('arnazon')).toContain('amazon')
      expect(typosquatReadings('dep0p')).toContain('depop')
    })

    it('finds a brand run into an impersonation word, or beside one', () => {
      expect(brandInName('depopsupport')?.impersonating).toBe(true)
      expect(brandInName('Vinted Seller Support')?.brand.id).toBe('vinted')
      expect(brandInName('ebay-verify')?.impersonating).toBe(true)
    })

    it('treats filler as nothing: "Depop Shop" is the brand', () => {
      expect(brandInName('Depop Shop')?.bare).toBe(true)
    })

    it('flags a name built from two or more lure words, not one', () => {
      expect(lureWordsInName('Secure Document Portal')).toEqual(['secure', 'document', 'portal'])
      expect(lureWordsInName('Review Studio')).toEqual([])
    })

    it('reads a throwaway identity, and leaves a matching one', () => {
      expect(throwawayIdentity('v5x6g9123@example.com', null)).toMatch(/digits/)
      expect(throwawayIdentity('xkqwrtzp@example.com', null)).toMatch(/random/)
      expect(throwawayIdentity('zufendsk@example.com', 'makayo mist')).toMatch(/shares nothing/)
      expect(throwawayIdentity('jane.baker@example.com', 'Jane Baker')).toBeNull()
      expect(throwawayIdentity('jbaker@example.com', null)).toBeNull()
    })

    it('groups addresses by network', () => {
      expect(ipNetwork('178.214.102.18')).toBe('178.214.102')
      expect(ipNetwork('2001:db8:85a3::8a2e:370:7334')).toBe('2001:db8:85a3')
      expect(ipNetwork('not-an-ip')).toBeNull()
    })

    it('reaches each verdict from its signals', () => {
      expect(verdictFor([])).toBe('clear')
      expect(verdictFor([{ code: 'hosting-ip', strength: 'soft', detail: '' }])).toBe('clear')
      expect(
        verdictFor([
          { code: 'hosting-ip', strength: 'soft', detail: '' },
          { code: 'lure-name', strength: 'soft', detail: '' },
        ]),
      ).toBe('review')
      expect(verdictFor([{ code: 'brand-name', strength: 'brand', detail: '' }])).toBe('review')
      expect(
        verdictFor([
          { code: 'brand-name', strength: 'brand', detail: '' },
          { code: 'hosting-ip', strength: 'soft', detail: '' },
        ]),
      ).toBe('hold')
      expect(verdictFor([{ code: 'known-bad-ip', strength: 'strong', detail: '' }])).toBe('hold')
    })
  })
})
