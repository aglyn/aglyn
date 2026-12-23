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
 * The native apps' consent-group editor is a port of `consent-group-editing.ts`,
 * `consent-group-review.ts` and `classifyConsentGroupsFailure` (AGL-4305). Its
 * Swift and Kotlin tests read `consent-group-native-fixture.json`; this spec
 * recomputes the fixture from the console's own functions, so a change here
 * that the apps have not picked up fails before it ships.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildConsentGroupDeclaration,
  describeConsentGroupDraft,
  validateConsentGroupDraft,
  type ConsentGroupDraft,
} from './consent-group-editing'
import { describeConsentGroupReview } from './consent-group-review'
import { classifyConsentGroupsFailure } from './consent-groups-api'

const FIXTURE = join(__dirname, 'consent-group-native-fixture.json')

const current = [
  { id: 'cg_a', name: 'Bakery family', hostIds: ['h1', 'h2'] },
  { id: 'cg_b', name: 'Studios', hostIds: ['h3', 'h4', 'h5'] },
]
const names: Record<string, string> = {
  h1: 'Bakery',
  h2: 'Catering',
  h3: 'Cafe',
  h4: 'Studio',
  h5: 'Shop',
  h6: 'Market',
}
const siteName = (id: string) => names[id] ?? id
const preview = {
  before: {},
  after: {},
  lines: [],
  disclosures: [],
  capturesDisclosing: ['form', 'newsletter'],
  inherited: [{ hostId: 'h6', refusals: 1234 }],
  carries: [
    {
      toHostId: 'h1',
      fromHostId: 'h3',
      siteSuppressions: 2,
      topicOptOuts: 1,
      paces: 1,
      retainedRefusals: 0,
    },
  ],
  pendingHolds: [{ hostId: 'h3', topicId: 't', count: 3, releasedHostIds: [] }],
  partialAccessMembers: 2,
  forwardPolicyWarning: { hostIds: ['h6'], enforceFromMs: 1767268800000 },
  participants: [
    {
      pluginId: 'crm',
      lines: [
        { id: 'crm.combine', text: 'x', count: 5, severity: 'info' as const },
        { id: 'crm.copy', text: 'y', count: 1, severity: 'info' as const },
        { id: 'other.thing', text: 'Something else.', count: null, severity: 'warning' as const },
      ],
    },
    { pluginId: 'z', lines: null },
  ],
  discarded: ['cg_old'],
  estimate: 'minutes' as const,
}
const drafts: ConsentGroupDraft[] = [
  { mode: 'create', groupId: null, name: 'New one', hostIds: ['h6', 'h3'] },
  { mode: 'edit', groupId: 'cg_a', name: 'Bakery family', hostIds: ['h1', 'h2', 'h6', 'h4', 'h5'] },
  { mode: 'edit', groupId: 'cg_b', name: 'Studio row', hostIds: ['h3'] },
  { mode: 'dissolve', groupId: 'cg_b', name: '', hostIds: [] },
  { mode: 'edit', groupId: 'cg_a', name: 'Studios', hostIds: ['h1'] },
  { mode: 'edit', groupId: 'cg_a', name: 'Bakery group', hostIds: ['h1', 'h2'] },
  { mode: 'edit', groupId: 'cg_a', name: 'Bakery family', hostIds: ['h1', 'h3'] },
]
const failures: Array<[number, unknown, 'preview' | 'apply' | 'cancel']> = [
  [400, { errors: [{ code: 'site-in-two-groups', groupIndex: 1, hostId: 'h1' }] }, 'apply'],
  [400, { error: 'Bad' }, 'preview'],
  [409, { current: { cg_a: { name: 'X', hostIds: ['h1', 'h2'] } } }, 'apply'],
  [409, { changeId: 'c1' }, 'apply'],
  [409, {}, 'cancel'],
  [403, { reason: 'email-unverified' }, 'apply'],
  [403, {}, 'apply'],
  [401, {}, 'apply'],
  [500, null, 'apply'],
]

function compute() {
  return JSON.parse(
    JSON.stringify({
      current,
      names,
      preview,
      cases: drafts.map((draft) => {
        const change = describeConsentGroupDraft(current, draft)
        return {
          draft,
          change,
          declaration: buildConsentGroupDeclaration(current, draft),
          errors: validateConsentGroupDraft(current, draft),
          review: describeConsentGroupReview({ change, preview, siteName, awaitsConfirmation: true }),
          reviewNoPreview: describeConsentGroupReview({
            change,
            preview: null,
            siteName,
            awaitsConfirmation: false,
          }),
        }
      }),
      failures: failures.map(([status, body, action]) => ({
        status,
        body,
        action,
        failure: classifyConsentGroupsFailure(status, body, action),
      })),
    }),
  )
}

describe('consent-group native fixture', () => {
  it('matches what the console computes today', () => {
    if (process.env['UPDATE_NATIVE_FIXTURE'] === '1') {
      // `UPDATE_NATIVE_FIXTURE=1 npx jest <this spec>` rewrites it after a deliberate change.
      require('node:fs').writeFileSync(FIXTURE, `${JSON.stringify(compute(), null, 2)}\n`)
    }
    expect(JSON.parse(readFileSync(FIXTURE, 'utf8'))).toEqual(compute())
  })
})
