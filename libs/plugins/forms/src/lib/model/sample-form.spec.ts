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

/* The submit and upload routes' test for a new site's sample form (AGL-4285). */
import { isUnclaimedSampleForm } from './sample-form'

describe('isUnclaimedSampleForm', () => {
  it('refuses a marked form with no version: it is on no page', () => {
    expect(isUnclaimedSampleForm({ sample: true })).toBe(true)
  })

  it('lets through a sample the owner opened or published, and every form of theirs', () => {
    expect(isUnclaimedSampleForm({ sample: true, versionId: 'v1' })).toBe(false)
    expect(isUnclaimedSampleForm({ displayName: 'Contact' } as never)).toBe(false)
    expect(isUnclaimedSampleForm(null)).toBe(false)
  })
})
