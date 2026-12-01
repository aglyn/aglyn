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
  isTestAddress,
  maskAddress,
  planTapToPayLaunch,
  tapToPayReleased,
  tapToPayStoreRefusal,
  type TapToPayLaunchPerson,
  type TapToPayLaunchStore,
} from './tap-to-pay-launch'

const noCanary = (email: string) => email.includes('+signup-canary')

function store(overrides: Partial<TapToPayLaunchStore> = {}): TapToPayLaunchStore {
  return {
    orgId: 'org-1',
    hostId: 'host-1',
    orgName: 'Acme Builders',
    orgSlug: 'acme',
    hostSlug: 'shop',
    commerceEnabled: true,
    chargesReady: true,
    currency: 'USD',
    registers: 1,
    banned: false,
    canary: false,
    managerUids: ['owner'],
    registerUids: [],
    ...overrides,
  }
}

function person(uid: string, overrides: Partial<TapToPayLaunchPerson> = {}): TapToPayLaunchPerson {
  return {
    uid,
    email: `${uid}@example.com`,
    staff: false,
    disabled: false,
    declinedProductEmail: false,
    suppressed: false,
    posIosDevices: 0,
    emailedAtMs: null,
    pushedAtMs: null,
    ...overrides,
  }
}

const people = (...list: TapToPayLaunchPerson[]) => new Map(list.map((entry) => [entry.uid, entry]))

describe('the Tap to Pay on iPhone launch audience (AGL-4061)', () => {
  it('takes a store that runs Commerce, can be charged, sells in US dollars and has a register', () => {
    expect(tapToPayStoreRefusal(store())).toBeNull()
    expect(tapToPayStoreRefusal(store({ commerceEnabled: false }))).toBe('commerce-off')
    expect(tapToPayStoreRefusal(store({ chargesReady: false }))).toBe('not-charging')
    expect(tapToPayStoreRefusal(store({ currency: 'CAD' }))).toBe('not-us')
    expect(tapToPayStoreRefusal(store({ currency: 'usd' }))).toBeNull()
    expect(tapToPayStoreRefusal(store({ registers: 0 }))).toBe('no-register')
    expect(tapToPayStoreRefusal(store({ banned: true }))).toBe('banned')
    expect(tapToPayStoreRefusal(store({ canary: true }))).toBe('canary')
  })

  it('emails the owner, admins and register users, and pushes those with Aglyn POS on an iPhone', () => {
    const plan = planTapToPayLaunch(
      [store({ managerUids: ['owner', 'admin'], registerUids: ['cashier', 'owner'] })],
      people(person('owner', { posIosDevices: 1 }), person('admin'), person('cashier', { posIosDevices: 2 })),
      noCanary,
    )
    expect(plan.stores.eligible).toBe(1)
    expect(plan.email.map((entry) => [entry.uid, entry.manager])).toEqual([
      ['owner', true],
      ['admin', true],
      ['cashier', false],
    ])
    expect(plan.push.map((entry) => entry.uid)).toEqual(['owner', 'cashier'])
    expect(plan.pushSkipped).toEqual({ 'no-pos-iphone': 1 })
  })

  it('reaches no one at a store that cannot take it', () => {
    const plan = planTapToPayLaunch(
      [store({ currency: 'EUR' }), store({ hostId: 'host-2', registers: 0 })],
      people(person('owner', { posIosDevices: 1 })),
      noCanary,
    )
    expect(plan.audience).toEqual([])
    expect(plan.stores.refused).toEqual({ 'not-us': 1, 'no-register': 1 })
  })

  it('tells each person once, about the first store that names them', () => {
    const plan = planTapToPayLaunch(
      [store({ hostId: 'host-1' }), store({ hostId: 'host-2', orgId: 'org-2', managerUids: ['owner'] })],
      people(person('owner')),
      noCanary,
    )
    expect(plan.email).toHaveLength(1)
    expect(plan.email[0]?.store.hostId).toBe('host-1')
  })

  it('never emails a test, staff, disabled, suppressed or declined account, or one already sent', () => {
    const skips = [
      person('a', { email: 'jordan@example.test' }),
      person('b', { email: 'ops+signup-canary-1@example.com' }),
      person('c', { staff: true }),
      person('d', { disabled: true }),
      person('e', { suppressed: true }),
      person('f', { declinedProductEmail: true }),
      person('g', { emailedAtMs: 1 }),
      person('h', { email: null }),
    ]
    const plan = planTapToPayLaunch(
      [store({ managerUids: skips.map((entry) => entry.uid) })],
      people(...skips),
      noCanary,
    )
    expect(plan.email).toEqual([])
    expect(plan.emailSkipped).toEqual({
      'test-account': 2,
      staff: 1,
      disabled: 1,
      suppressed: 1,
      'declined-product-email': 1,
      'already-sent': 1,
      'no-email': 1,
    })
  })

  it('never pushes a test, staff or disabled account, or one already pushed', () => {
    const skips = [
      person('a', { email: 'pat@example.test', posIosDevices: 1 }),
      person('b', { staff: true, posIosDevices: 1 }),
      person('c', { disabled: true, posIosDevices: 1 }),
      person('d', { pushedAtMs: 5, posIosDevices: 1 }),
    ]
    const plan = planTapToPayLaunch([store({ managerUids: skips.map((entry) => entry.uid) })], people(...skips), noCanary)
    expect(plan.push).toEqual([])
    expect(plan.pushSkipped).toEqual({ 'test-account': 1, staff: 1, disabled: 1, 'already-sent': 1 })
  })

  it('pushes someone who said No to product email, since the push follows the device’s own permission', () => {
    const plan = planTapToPayLaunch(
      [store()],
      people(person('owner', { declinedProductEmail: true, posIosDevices: 1 })),
      noCanary,
    )
    expect(plan.email).toEqual([])
    expect(plan.push.map((entry) => entry.uid)).toEqual(['owner'])
  })

  it('is released only when the deployment says exactly true', () => {
    expect(tapToPayReleased({})).toBe(false)
    expect(tapToPayReleased({ TAP_TO_PAY_IPHONE_RELEASED: '1' })).toBe(false)
    expect(tapToPayReleased({ TAP_TO_PAY_IPHONE_RELEASED: 'yes' })).toBe(false)
    expect(tapToPayReleased({ TAP_TO_PAY_IPHONE_RELEASED: 'TRUE' })).toBe(true)
    expect(tapToPayReleased({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })).toBe(true)
  })

  it('treats a .test address or the canary as a test account, and masks an address', () => {
    expect(isTestAddress('jordan@example.test', noCanary)).toBe(true)
    expect(isTestAddress('jordan@example.com', noCanary)).toBe(false)
    expect(maskAddress('jordan@example.com')).toBe('j***@example.com')
    expect(maskAddress(null)).toBe('(none)')
  })
})
