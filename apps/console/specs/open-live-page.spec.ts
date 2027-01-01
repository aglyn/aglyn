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
'use client'

/** A team-only page is entered as the team from its View controls (AGL-4356). */

const mockOpenSitePreview = jest.fn()
jest.mock('@aglyn/tenant-feature-instance/components/site-preview-switch', () => ({
  openSitePreview: (...args: unknown[]) => mockOpenSitePreview(...args),
}))

import { livePageIsTeamOnly, teamOnlyLivePageClick } from '../utils/open-live-page'

const user = { uid: 'u1' } as never
const base = {
  user,
  hostId: 'h1',
  screenId: 's1',
  liveUrl: 'https://shop.example/custom/kit',
}

describe('teamOnlyLivePageClick', () => {
  beforeEach(() => mockOpenSitePreview.mockReset())

  it('leaves a public page to its own link', () => {
    expect(teamOnlyLivePageClick({ ...base, host: {} })).toBeUndefined()
    expect(
      teamOnlyLivePageClick({ ...base, host: { previewScreens: { other: true } } }),
    ).toBeUndefined()
  })

  it('opens a page in preview through the sign-in link, landing on the page', () => {
    const click = teamOnlyLivePageClick({
      ...base,
      host: { previewScreens: { s1: true } },
    })
    const preventDefault = jest.fn()
    click?.({ preventDefault } as never)
    expect(preventDefault).toHaveBeenCalled()
    expect(mockOpenSitePreview).toHaveBeenCalledWith(
      user,
      'h1',
      'https://shop.example/custom/kit',
      '/custom/kit',
    )
  })

  it('does the same for a whole site in preview or maintenance', () => {
    expect(livePageIsTeamOnly({ preview: true }, 's1')).toBe(true)
    expect(livePageIsTeamOnly({ maintenance: true }, 's1')).toBe(true)
  })

  it('has nothing to open without an address', () => {
    expect(
      teamOnlyLivePageClick({
        ...base,
        liveUrl: undefined,
        host: { previewScreens: { s1: true } },
      }),
    ).toBeUndefined()
  })
})
