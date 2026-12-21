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
import { normalizeCrmActivityParticipantIds, type CrmActivityRow } from '@aglyn/aglyn'
import { mergeActivityWindows } from './activity-queries'

jest.mock('@aglyn/tenant-feature-instance', () => ({}))

/*
 * EVERYONE ON A CALL (AGL-4258): who is stored as the others on a call, and
 * how a contact's own rows and the calls they were one of the others on
 * become one timeline.
 */
describe('normalizeCrmActivityParticipantIds', () => {
  it('keeps contact ids once, in order, and never the entry’s own Name', () => {
    expect(
      normalizeCrmActivityParticipantIds([' c-2 ', 'c-1', 'c-3', 'c-2', '', 7, 'a/b'], 'c-1'),
    ).toEqual(['c-2', 'c-3'])
  })

  it('reads anything but an array as nobody, and caps the list at ten', () => {
    expect(normalizeCrmActivityParticipantIds('c-2', null)).toEqual([])
    const many = Array.from({ length: 14 }, (_v, index) => `c-${index}`)
    expect(normalizeCrmActivityParticipantIds(many)).toHaveLength(10)
  })
})

describe('mergeActivityWindows', () => {
  const row = (id: string, atMs: number, visibleTo: string[] = ['org']) =>
    ({ $id: id, kind: 'call', body: id, atMs, visibleTo }) as unknown as CrmActivityRow

  it('lists both newest first, each entry once', () => {
    const own = [row('a', 300), row('b', 100)]
    const participating = [row('c', 200), row('a', 300)]
    expect(mergeActivityWindows(own, participating, null).map((r) => r.$id)).toEqual(['a', 'c', 'b'])
  })

  it('keeps a site’s view to the rows its tokens may see', () => {
    const participating = [row('mine', 200, ['host:h-1']), row('theirs', 100, ['host:h-2'])]
    expect(mergeActivityWindows([], participating, ['host:h-1']).map((r) => r.$id)).toEqual(['mine'])
  })
})
