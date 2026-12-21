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
  accountScreenReference,
  accountScreenReviewId,
  accountScreenSignature,
  DEFAULT_ACCOUNT_SCREEN_SETTINGS,
  effectiveAccountScreenVerdict,
  normalizeAccountScreenSettings,
  type AccountScreenSubject,
} from './account-risk-review'

describe('running the account screen (AGL-4267)', () => {
  describe('settings', () => {
    it('runs with empty lists and every switch on when an install has no document', () => {
      expect(normalizeAccountScreenSettings(null)).toEqual(DEFAULT_ACCOUNT_SCREEN_SETTINGS)
    })

    it('reads the operator lists, lower-cased and trimmed, and bounds the numbers', () => {
      const settings = normalizeAccountScreenSettings({
        enabled: false,
        holdEnabled: false,
        ipPrefixes: [' 2.27.243. ', 7, ''],
        hostingPrefixes: ['178.214.102.'],
        lookbackHours: 10_000,
        maxPerRun: 0,
      })
      expect(settings).toEqual({
        enabled: false,
        holdEnabled: false,
        ipPrefixes: ['2.27.243.'],
        hostingPrefixes: ['178.214.102.'],
        lookbackHours: 24 * 14,
        maxPerRun: DEFAULT_ACCOUNT_SCREEN_SETTINGS.maxPerRun,
      })
    })
  })

  describe('a person keeps the last word', () => {
    const young = { ageDays: 0, holdEnabled: true, priorStatus: null }

    it('holds a young workspace the screen would hold', () => {
      expect(effectiveAccountScreenVerdict({ ...young, verdict: 'hold' })).toBe('hold')
    })

    it('never holds a workspace 14 or more days old: it is flagged for review', () => {
      expect(effectiveAccountScreenVerdict({ ...young, verdict: 'hold', ageDays: 30 })).toBe('review')
      expect(effectiveAccountScreenVerdict({ ...young, verdict: 'hold', ageDays: null })).toBe('review')
    })

    it('never holds one staff already dismissed', () => {
      expect(effectiveAccountScreenVerdict({ ...young, verdict: 'hold', priorStatus: 'dismissed' })).toBe('review')
    })

    it('files rows but never holds when holds are switched off', () => {
      expect(effectiveAccountScreenVerdict({ ...young, verdict: 'hold', holdEnabled: false })).toBe('review')
    })

    it('leaves clear alone', () => {
      expect(effectiveAccountScreenVerdict({ ...young, verdict: 'clear', priorStatus: 'dismissed' })).toBe('clear')
    })
  })

  describe('one review per change', () => {
    const subject: AccountScreenSubject = {
      orgId: 'org1',
      orgName: 'depop',
      uid: 'u1',
      email: 'a@example.com',
      displayName: 'A',
      ips: ['1.2.3.4', '5.6.7.8'],
      hosts: [{ id: 'h1', name: 'depop', subdomain: 'depop' }],
      ageDays: 0,
    }

    it('keeps the same signature for the same reading, whatever order the IPs came in', () => {
      const settings = DEFAULT_ACCOUNT_SCREEN_SETTINGS
      expect(accountScreenSignature({ ...subject, ips: ['5.6.7.8', '1.2.3.4'] }, settings)).toBe(
        accountScreenSignature(subject, settings),
      )
    })

    it('changes it when a site, an address or the operator lists change', () => {
      const settings = DEFAULT_ACCOUNT_SCREEN_SETTINGS
      const before = accountScreenSignature(subject, settings)
      expect(
        accountScreenSignature({ ...subject, hosts: [...subject.hosts, { id: 'h2', name: 'x', subdomain: 'x' }] }, settings),
      ).not.toBe(before)
      expect(accountScreenSignature({ ...subject, ips: ['9.9.9.9'] }, settings)).not.toBe(before)
      expect(accountScreenSignature(subject, { ...settings, ipPrefixes: ['9.'] })).not.toBe(before)
    })

    it('gives each workspace one stable row and an AS- reference', () => {
      const id = accountScreenReviewId('KXL5BRrpbz')
      expect(id).toBe(accountScreenReviewId('KXL5BRrpbz'))
      expect(id).not.toBe(accountScreenReviewId('other'))
      expect(accountScreenReference(id)).toMatch(/^AS-[0-9A-F]{10}$/)
    })
  })
})
