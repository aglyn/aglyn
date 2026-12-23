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

import { resetPluginServicesForTests } from './plugin-services'
import {
  SAMPLE_EMAIL_DOMAIN,
  SAMPLE_PEOPLE,
  countSiteSampleData,
  isSampleEmail,
  isSamplePhone,
  isSampleRecord,
  listPluginSampleData,
  readHostSampleData,
  registerLazyPluginSampleData,
  registerPluginSampleData,
  removeSiteSampleData,
  seedSiteSampleData,
  withoutSampleRecords,
  type PluginSampleDataProvider,
  type SampleDataSite,
} from './plugin-sample-data'
import { pluginSmsMessaging, registerPluginSmsMessaging } from './plugin-sms-messaging'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

function provider(label: string, wrote: number): PluginSampleDataProvider & {
  seed: jest.Mock
  remove: jest.Mock
  count: jest.Mock
} {
  return {
    label,
    seed: jest.fn(async () => wrote),
    remove: jest.fn(async () => wrote),
    count: jest.fn(async () => wrote),
  }
}

describe('sample data seam (AGL-4285)', () => {
  beforeEach(() => resetPluginServicesForTests())

  it('seeds only the plugins that run on the new site', async () => {
    const crm = provider('Contacts', 4)
    const commerce = provider('Products', 9)
    registerPluginSampleData(crm, { pluginId: 'crm' })
    registerPluginSampleData(commerce, { pluginId: 'commerce' })

    const seeded = await seedSiteSampleData(site, ['crm'])

    expect(seeded).toEqual({ crm: 4 })
    expect(crm.seed).toHaveBeenCalledWith(site)
    expect(commerce.seed).not.toHaveBeenCalled()
  })

  it('keeps one plugin failing from stopping the others, and reports it', async () => {
    const broken = provider('Broken', 0)
    broken.seed.mockRejectedValue(new Error('boom'))
    const forms = provider('Inbox messages', 3)
    registerPluginSampleData(broken, { pluginId: 'bookings' })
    registerPluginSampleData(forms, { pluginId: 'forms' })
    const onError = jest.fn()

    const seeded = await seedSiteSampleData(site, ['bookings', 'forms'], onError)

    expect(seeded).toEqual({ bookings: null, forms: 3 })
    expect(onError).toHaveBeenCalledWith('bookings', expect.any(Error))
  })

  it('removes through every provider, even one whose plugin is off now', async () => {
    const crm = provider('Contacts', 4)
    const forms = provider('Inbox messages', 3)
    forms.remove.mockRejectedValue(new Error('offline'))
    registerPluginSampleData(crm, { pluginId: 'crm' })
    registerPluginSampleData(forms, { pluginId: 'forms' })
    const onError = jest.fn()

    const removed = await removeSiteSampleData({ orgId: 'org-1', hostId: 'host-1' }, onError)

    expect(removed).toEqual({ crm: 4, forms: null })
    expect(crm.remove).toHaveBeenCalledWith({ orgId: 'org-1', hostId: 'host-1' })
    expect(onError).toHaveBeenCalledWith('forms', expect.any(Error))
  })

  it('loads a lazy provider only when it is used', async () => {
    const real = provider('Bookings', 5)
    const load = jest.fn(async () => real)
    registerLazyPluginSampleData('Bookings', load, { pluginId: 'bookings' })

    expect(listPluginSampleData()).toEqual([{ pluginId: 'bookings', label: 'Bookings' }])
    expect(load).not.toHaveBeenCalled()

    expect(await seedSiteSampleData(site, ['bookings'])).toEqual({ bookings: 5 })
    expect(await countSiteSampleData({ orgId: 'org-1', hostId: 'host-1' })).toEqual({ bookings: 5 })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('reads the site record the banner shows, and nothing else', () => {
    expect(readHostSampleData(null)).toBeNull()
    expect(readHostSampleData({})).toBeNull()
    expect(readHostSampleData({ sampleData: { seededAtMs: 1, pluginIds: [] } })).toBeNull()
    expect(
      readHostSampleData({ sampleData: { seededAtMs: 1, pluginIds: ['crm', 7], labels: ['Contacts'] } }),
    ).toEqual({ seededAtMs: 1, pluginIds: ['crm'], labels: ['Contacts'] })
  })

  it('tells sample records, addresses and numbers apart from real ones', () => {
    expect(isSampleRecord({ sample: true })).toBe(true)
    expect(isSampleRecord({ sample: 'true' })).toBe(false)
    expect(isSampleRecord(null)).toBe(false)
    expect(withoutSampleRecords([{ id: 1, sample: true }, { id: 2 }])).toEqual([{ id: 2 }])

    expect(isSampleEmail(`jordan.lee@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    expect(isSampleEmail('Jordan <jordan.lee@SAMPLE.example.com>')).toBe(true)
    expect(isSampleEmail('someone@example.com')).toBe(false)
    expect(isSampleEmail('a@notsample.example.com')).toBe(false)

    expect(isSamplePhone('(512) 555-0101')).toBe(true)
    expect(isSamplePhone('+15125550101')).toBe(true)
    // Another reserved number is nobody's sample.
    expect(isSamplePhone('+1 512 555 0123')).toBe(false)
    expect(isSamplePhone('(555) 010-4477')).toBe(false)
    expect(isSamplePhone(undefined)).toBe(false)
  })

  it('gives every sample person a sample address and number', () => {
    for (const person of Object.values(SAMPLE_PEOPLE)) {
      expect(isSampleEmail(person.email)).toBe(true)
      expect(isSamplePhone(person.phone)).toBe(true)
      expect(person.name.startsWith('Sample: ')).toBe(true)
    }
  })

  it('never hands a text to a sample number to the provider', async () => {
    const send = jest.fn(async () => ({ status: 'sent' as const }))
    registerPluginSmsMessaging({ isConfigured: () => true, send } as never, { pluginId: 'sms' })
    const sms = pluginSmsMessaging()

    const outcome = await sms?.send({
      to: SAMPLE_PEOPLE.jordan.phone,
      body: 'Your order shipped',
      hostId: 'host-1',
      purpose: 'transactional',
    })

    expect(outcome).toEqual({ status: 'suppressed' })
    expect(send).not.toHaveBeenCalled()
  })
})
