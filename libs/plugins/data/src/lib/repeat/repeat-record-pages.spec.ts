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
 * The one rule both readers of a repeat's rows apply — the published page's
 * and the besigner's canvas preview: which records win, in what order, and,
 * for a filtered repeat, that the filter runs BEFORE the window.
 */

import { REPEAT_MAX_RECORDS } from '@aglyn/aglyn/app-utils/expand-repeatables'
import {
  REPEAT_FILTER_SCAN_RECORDS,
  repeatReadBound,
  repeatRecordsFromPages,
  type RepeatRecordSnapshot,
} from './repeat-record-pages'

const pad = (index: number) => String(index).padStart(3, '0')

/** 285 records in editor order, three per slug. */
const records: RepeatRecordSnapshot[] = Array.from({ length: 285 }, (_, index) => ({
  id: `m${pad(index)}`,
  data: { order: index, values: { title: `Shot ${index}`, slug: `p-${index % 95}` } },
}))

describe('repeatRecordsFromPages', () => {
  it('windows an unfiltered repeat to the first records in editor order', () => {
    const rows = repeatRecordsFromPages(records.slice(0, REPEAT_MAX_RECORDS), [])
    expect(rows).toHaveLength(REPEAT_MAX_RECORDS)
    expect(rows[0]).toEqual({ title: 'Shot 0', slug: 'p-0', $id: 'm000' })
  })

  it('filters before the window, so records past it can match', () => {
    const rows = repeatRecordsFromPages(records, [], {
      fieldId: 'slug',
      op: '==',
      value: 'p-90',
    })
    expect(rows.map((row) => row['title'])).toEqual(['Shot 90', 'Shot 185', 'Shot 280'])
  })

  it('still renders at most the window when the filter matches more', () => {
    const rows = repeatRecordsFromPages(records, [], {
      fieldId: 'title',
      op: 'contains',
      value: 'Shot',
    })
    expect(rows).toHaveLength(REPEAT_MAX_RECORDS)
    expect(rows.at(-1)?.['title']).toBe(`Shot ${REPEAT_MAX_RECORDS - 1}`)
  })

  it('reads deeper only for a filtered repeat', () => {
    expect(repeatReadBound()).toBe(REPEAT_MAX_RECORDS)
    expect(repeatReadBound({ fieldId: 'slug', op: '==', value: 'x' })).toBe(
      REPEAT_FILTER_SCAN_RECORDS,
    )
  })
})
