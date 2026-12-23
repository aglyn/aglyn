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
 * Choices split into steps (AGL-4309): each Choices element shows some
 * groups, and a pick in one must never add the other steps' picks again.
 */

import { mergeStepPicks } from './product-page-model'

const pick = (groupId: string, optionId: string) => ({ groupId, optionId })

describe('mergeStepPicks', () => {
  it('keeps one pick per step however many steps are answered', () => {
    let picks: { groupId: string; optionId: string }[] = []
    // Each step's cards answer with the whole list, as the cards do.
    for (const [group, option] of [['fit', 'adult'], ['jersey', 'm'], ['pants', '32'], ['gloves', 'm']]) {
      const answer = [...picks.filter((entry) => entry.groupId !== group), pick(group, option)]
      picks = mergeStepPicks(picks, answer, [{ id: group }])
    }
    expect(picks).toEqual([pick('fit', 'adult'), pick('jersey', 'm'), pick('pants', '32'), pick('gloves', 'm')])
  })

  it('replaces a step’s pick and leaves the other steps alone', () => {
    const picks = [pick('fit', 'adult'), pick('jersey', 'm')]
    const answer = [pick('fit', 'adult'), pick('jersey', 'l')]
    expect(mergeStepPicks(picks, answer, [{ id: 'jersey' }])).toEqual([pick('fit', 'adult'), pick('jersey', 'l')])
  })

  it('clears a step when its answer holds none of its groups', () => {
    expect(mergeStepPicks([pick('fit', 'adult'), pick('jersey', 'm')], [pick('fit', 'adult')], [{ id: 'jersey' }])).toEqual([
      pick('fit', 'adult'),
    ])
  })
})
