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
 * How many datasets a workspace holds against its plan (AGL-4285): every
 * dataset but a new site's sample one, which never uses the allowance.
 *
 * SDK-free, so a spec's double serves: anything with `count()` and
 * `where(field, '==', value).count()` whose aggregate `read` resolves.
 * The sample count is a courtesy: a double without `where`, or a read that
 * fails, counts no samples, which makes the allowance stricter by one
 * dataset at most, never looser.
 */

interface CountSnapshot {
  data(): { count: number }
}

/** A datasets collection or query the Admin SDK can count and filter. */
export interface HeldDatasetsQuery<A> {
  count(): A
  where?(field: string, op: '==', value: boolean): { count(): A }
}

/** The marker a sample dataset carries, `true` (the seam's `SAMPLE_RECORD_FIELD`). */
const SAMPLE_FIELD = 'sample'

export async function countHeldDatasets<A>(
  datasets: HeldDatasetsQuery<A>,
  read: (aggregate: A) => Promise<CountSnapshot> = (aggregate) =>
    (aggregate as unknown as { get(): Promise<CountSnapshot> }).get(),
): Promise<number> {
  const total = Number((await read(datasets.count())).data().count) || 0
  if (typeof datasets.where !== 'function') return total
  let samples = 0
  try {
    samples = Number((await read(datasets.where(SAMPLE_FIELD, '==', true).count())).data().count) || 0
  } catch (error) {
    console.warn('[data] could not count sample datasets to leave out of the allowance', error)
  }
  return Math.max(0, total - samples)
}
