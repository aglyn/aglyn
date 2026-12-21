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
import { setRegisteringPluginId } from '../app-utils/registering-plugin'
import {
  applySiteCreateAnswers,
  readSiteCreateAnswers,
  registerPluginSiteCreateAnswers,
} from './plugin-site-create-answers'
import { resetPluginServicesForTests } from './plugin-services'

const site = { orgId: 'org-1', hostId: 'host-1', uid: 'uid-1' }

beforeEach(() => {
  resetPluginServicesForTests()
  setRegisteringPluginId(undefined)
})

describe('readSiteCreateAnswers (AGL-4061)', () => {
  it('is null for no answers, or anything that is not an object of them', () => {
    expect(readSiteCreateAnswers(undefined)).toBeNull()
    expect(readSiteCreateAnswers('commerce')).toBeNull()
    expect(readSiteCreateAnswers([{ choice: 'none' }])).toBeNull()
    expect(readSiteCreateAnswers({})).toBeNull()
    expect(readSiteCreateAnswers({ commerce: null })).toBeNull()
  })

  it('keeps plugin ids it can read and answers of a sane size', () => {
    expect(
      readSiteCreateAnswers({
        commerce: { choice: 'none' },
        'not a plugin': { choice: 'none' },
        big: 'x'.repeat(5_000),
      }),
    ).toEqual({ commerce: { choice: 'none' } })
  })
})

describe('applySiteCreateAnswers (AGL-4061)', () => {
  it('hands each answer to its own plugin, only where the plugin runs on the site', async () => {
    const seen: Array<[string, unknown]> = []
    registerPluginSiteCreateAnswers(
      { apply: async (answer) => void seen.push(['commerce', answer]) },
      { pluginId: 'commerce' },
    )
    registerPluginSiteCreateAnswers(
      { apply: async (answer) => void seen.push(['bookings', answer]) },
      { pluginId: 'bookings' },
    )
    const applied = await applySiteCreateAnswers(
      { commerce: { choice: 'none' }, bookings: { x: 1 }, forms: { y: 2 } },
      site,
      ['commerce', 'forms'],
    )
    expect(applied).toEqual(['commerce'])
    expect(seen).toEqual([['commerce', { choice: 'none' }]])
  })

  it('reports a handler that throws and still runs the others', async () => {
    registerPluginSiteCreateAnswers(
      {
        apply: async () => {
          throw new Error('boom')
        },
      },
      { pluginId: 'commerce' },
    )
    const ran = jest.fn(async (_answer: unknown, _site: unknown): Promise<void> => undefined)
    registerPluginSiteCreateAnswers({ apply: ran }, { pluginId: 'bookings' })
    const errors: string[] = []
    const applied = await applySiteCreateAnswers(
      { commerce: 1, bookings: 2 },
      site,
      ['commerce', 'bookings'],
      (pluginId) => errors.push(pluginId),
    )
    expect(errors).toEqual(['commerce'])
    expect(applied).toEqual(['bookings'])
    expect(ran).toHaveBeenCalledWith(2, site)
  })

  it('does nothing without answers', async () => {
    await expect(applySiteCreateAnswers(null, site, ['commerce'])).resolves.toEqual([])
  })
})
