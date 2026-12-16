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

/* The datasets a workspace holds against its plan (AGL-4285): every one but a sample. */
import { countHeldDatasets } from './held-datasets'

const aggregate = (count: number) => ({ get: async () => ({ data: () => ({ count }) }) })

describe('countHeldDatasets', () => {
  it('leaves a new site’s sample dataset out of the count', async () => {
    const datasets = { count: () => aggregate(4), where: () => ({ count: () => aggregate(1) }) }
    expect(await countHeldDatasets(datasets)).toBe(3)
  })

  it('reads through the caller’s reader, as a transaction does', async () => {
    const datasets = { count: () => 5, where: () => ({ count: () => 2 }) }
    const read = async (value: number) => ({ data: () => ({ count: value }) })
    expect(await countHeldDatasets(datasets, read)).toBe(3)
  })

  it('counts every dataset when the samples cannot be counted: stricter, never looser', async () => {
    expect(await countHeldDatasets({ count: () => aggregate(4) })).toBe(4)
    const failing = {
      count: () => aggregate(4),
      where: () => ({ count: () => ({ get: async () => Promise.reject(new Error('no index')) }) }),
    }
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await countHeldDatasets(failing)).toBe(4)
    warn.mockRestore()
  })
})
