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

/**
 * "Do you charge sales tax?" saved on the new store (AGL-4061), and only on a
 * store that has not decided.
 */

jest.mock('@aglyn/tenant-data-admin', () => {
  const fake = jest.requireActual('../testing/fake-firestore')
  return { firebaseAdmin: { app: () => ({ firestore: () => fake.fakeFirestore }) } }
})

import { fakeDocs, resetFakeFirestore } from '../testing/fake-firestore'
import { storeTaxDecided } from '../model/commerce-tax-step'
import { applyNewStoreTaxAnswer } from './new-store-tax'

const site = { orgId: 'org-1', hostId: 'host-1', uid: 'uid-1' }
const store = () => fakeDocs.get('hosts/host-1/settings/store')

beforeEach(() => resetFakeFirestore())

describe('applyNewStoreTaxAnswer', () => {
  it('saves each answer as the Taxes editor would, and the store reads as decided', async () => {
    await expect(applyNewStoreTaxAnswer({ choice: 'none' }, site)).resolves.toBe(true)
    expect(store()).toEqual({ tax: { mode: 'none' } })
    expect(storeTaxDecided(store()?.tax)).toBe(true)

    resetFakeFirestore()
    await applyNewStoreTaxAnswer({ choice: 'manual', pct: '6.25', country: 'us', state: 'tx' }, site)
    expect(store()?.tax).toEqual({
      mode: 'manual',
      origin: { country: 'US', state: 'TX' },
      rates: [{ country: 'US', state: 'TX', pct: 6.25 }],
    })
  })

  it('writes nothing for no answer, so the store decides later', async () => {
    await expect(applyNewStoreTaxAnswer(undefined, site)).resolves.toBe(false)
    await expect(applyNewStoreTaxAnswer({ choice: 'manual', pct: '', country: 'US' }, site)).resolves.toBe(false)
    expect(store()).toBeUndefined()
  })

  it('never replaces a decision already saved, and keeps the doc’s other settings', async () => {
    fakeDocs.set('hosts/host-1/settings/store', { currency: 'usd', tax: { mode: 'stripe' } })
    await expect(applyNewStoreTaxAnswer({ choice: 'none' }, site)).resolves.toBe(false)
    expect(store()).toEqual({ currency: 'usd', tax: { mode: 'stripe' } })

    fakeDocs.set('hosts/host-1/settings/store', { currency: 'usd' })
    await applyNewStoreTaxAnswer({ choice: 'stripe' }, site)
    expect(store()).toEqual({ currency: 'usd', tax: { mode: 'stripe' } })
  })
})
