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

import { describePlannedRecord, invalidEmailSetup, isSpfRecord, planEmailSetup } from './email-presets'

/** One-click email setup (AGL-4319): what each provider's setup writes. */

const DOMAIN = 'testbakery.com'
const MS_MX = 'testbakery-com.mail.protection.outlook.com'

describe('request', () => {
  it('needs a known provider, and Microsoft 365 its mail server', () => {
    expect(invalidEmailSetup({}, DOMAIN)).toEqual(['provider'])
    expect(invalidEmailSetup({ provider: 'yahoo' as never }, DOMAIN)).toEqual(['provider'])
    expect(invalidEmailSetup({ provider: 'google-workspace' }, DOMAIN)).toEqual([])
    expect(invalidEmailSetup({ provider: 'microsoft-365' }, DOMAIN)).toEqual(['mailServer'])
    expect(invalidEmailSetup({ provider: 'microsoft-365', mailServer: 'not a host' }, DOMAIN)).toEqual(['mailServer'])
    expect(invalidEmailSetup({ provider: 'microsoft-365', mailServer: MS_MX }, DOMAIN)).toEqual([])
  })
})

describe('plan', () => {
  it('writes Google Workspace’s mail server and SPF on an empty domain', () => {
    expect(planEmailSetup({ provider: 'google-workspace' }, DOMAIN, [])).toEqual({
      add: [
        { type: 'MX', name: '', value: 'smtp.google.com', mxPriority: 1 },
        { type: 'TXT', name: '', value: 'v=spf1 include:_spf.google.com ~all' },
      ],
      replace: [],
      kept: [],
    })
  })

  it('writes Microsoft 365’s mail server, SPF and autodiscover', () => {
    const plan = planEmailSetup({ provider: 'microsoft-365', mailServer: MS_MX.toUpperCase() }, DOMAIN, [])
    expect(plan.add).toEqual([
      { type: 'MX', name: '', value: MS_MX, mxPriority: 0 },
      { type: 'TXT', name: '', value: 'v=spf1 include:spf.protection.outlook.com -all' },
      { type: 'CNAME', name: 'autodiscover', value: 'autodiscover.outlook.com' },
    ])
  })

  it('replaces mail servers at the domain itself, and leaves a subdomain’s alone', () => {
    const existing = [
      { id: 'mx1', type: 'MX', name: '', value: 'mx1.oldmail.example' },
      { id: 'mx2', type: 'MX', name: '', value: 'mx2.oldmail.example' },
      { id: 'mx3', type: 'MX', name: 'news', value: 'mx.sender.example' },
    ]
    expect(planEmailSetup({ provider: 'google-workspace' }, DOMAIN, existing).replace.map((r) => r.id)).toEqual([
      'mx1',
      'mx2',
    ])
  })

  it('keeps an existing SPF policy instead of adding a second one', () => {
    const spf = { id: 'txt1', type: 'TXT', name: '', value: 'v=spf1 include:sender.example ~all' }
    const plan = planEmailSetup({ provider: 'google-workspace' }, DOMAIN, [spf])
    expect(plan.add.map((record) => record.type)).toEqual(['MX'])
    expect(plan.kept).toEqual([{ reason: 'spf-exists', record: spf }])
  })

  it('keeps an existing autodiscover record', () => {
    const taken = { id: 'c1', type: 'CNAME', name: 'autodiscover', value: 'autodiscover.oldmail.example' }
    const plan = planEmailSetup({ provider: 'microsoft-365', mailServer: MS_MX }, DOMAIN, [taken])
    expect(plan.add.map((record) => record.type)).toEqual(['MX', 'TXT'])
    expect(plan.kept).toEqual([{ reason: 'autodiscover-exists', record: taken }])
  })
})

describe('wording', () => {
  it('recognizes SPF, quoted or not, and nothing else', () => {
    expect(isSpfRecord({ type: 'TXT', value: 'v=spf1 -all' })).toBe(true)
    expect(isSpfRecord({ type: 'TXT', value: '"v=spf1 include:x.example ~all"' })).toBe(true)
    expect(isSpfRecord({ type: 'TXT', value: 'v=spf10' })).toBe(false)
    expect(isSpfRecord({ type: 'TXT', value: 'google-site-verification=abc' })).toBe(false)
    expect(isSpfRecord({ type: 'MX', value: 'v=spf1 -all' })).toBe(false)
  })

  it('describes each planned record in a plain line', () => {
    expect(describePlannedRecord({ type: 'MX', name: '', value: 'smtp.google.com', mxPriority: 1 }, DOMAIN)).toBe(
      'Mail server for testbakery.com: smtp.google.com',
    )
    expect(
      describePlannedRecord({ type: 'CNAME', name: 'autodiscover', value: 'autodiscover.outlook.com' }, DOMAIN),
    ).toBe('autodiscover.testbakery.com points to autodiscover.outlook.com')
  })
})
