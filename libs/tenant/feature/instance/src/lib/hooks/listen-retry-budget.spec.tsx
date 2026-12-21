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
 * The hand-written listen loops' retry budget (AGL-2949 alert, 2026-12-07).
 *
 * A refused session on a tab with a warm `persistentLocalCache` re-asked
 * `users/{uid}/orgs`, `users/{uid}/hostMemberships` and `orgs/{orgId}` every
 * ~400ms for 40 minutes: each resubscribe was answered from cache first, the
 * snapshot callback zeroed the attempt counter, and the budget was never
 * spent. These hold the replacement: only a server answer, or a listen that
 * stayed healthy for a while, gives the budget back.
 */

import { act, renderHook } from '@testing-library/react'
import {
  createListenRetryBudget,
  HEALTHY_LISTEN_MS,
} from './listen-retry-budget'

type Handlers = {
  next: (snapshot: unknown) => void
  error: (err?: { code?: string }) => void
}
const mockListens: Handlers[] = []

jest.mock('firebase/firestore', () => ({
  doc: (_firestore: unknown, path: string) => ({ path }),
  onSnapshot: (
    _ref: unknown,
    next: (snapshot: unknown) => void,
    error: (err?: { code?: string }) => void,
  ) => {
    mockListens.push({ next, error })
    return () => undefined
  },
  getDocFromServer: () => new Promise(() => undefined),
}))

import { resetConfirmedDocSharing, useConfirmedDoc } from './use-confirmed-doc'

describe('createListenRetryBudget', () => {
  it('a cached snapshot does not give the budget back', () => {
    const budget = createListenRetryBudget(() => 0)
    const spentEach: number[] = []
    for (let cycle = 0; cycle < 5; cycle += 1) {
      budget.opened()
      budget.answered(true)
      spentEach.push(budget.spend())
    }
    expect(spentEach).toEqual([0, 1, 2, 3, 4])
  })

  it('a server answer gives the budget back', () => {
    const budget = createListenRetryBudget(() => 0)
    budget.opened()
    expect(budget.spend()).toBe(0)
    budget.opened()
    expect(budget.spend()).toBe(1)
    budget.opened()
    budget.answered(false)
    expect(budget.spend()).toBe(0)
  })

  it('a listen that stayed healthy before failing is a fresh outage', () => {
    let now = 0
    const budget = createListenRetryBudget(() => now)
    budget.opened()
    expect(budget.spend()).toBe(0)
    budget.opened()
    expect(budget.spend()).toBe(1)
    budget.opened()
    now += HEALTHY_LISTEN_MS
    expect(budget.spend()).toBe(0)
  })
})

describe('useConfirmedDoc on a refused session with a warm cache', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockListens.length = 0
    resetConfirmedDocSharing()
  })
  afterEach(() => jest.useRealTimers())

  const firestore = {} as never
  const segments = ['orgs', 'org-1'] as const
  const cachedHit = {
    metadata: { fromCache: true },
    exists: () => true,
    id: 'org-1',
    data: () => ({ plan: 'pro' }),
  }

  it('stops re-asking once the budget is spent, and keeps what it showed', () => {
    const { result } = renderHook(() =>
      useConfirmedDoc<{ plan?: string }>(firestore, segments),
    )

    // Every reopen: the cache answers, then the server refuses.
    for (let cycle = 0; cycle < 40; cycle += 1) {
      const listen = mockListens[mockListens.length - 1]
      act(() => {
        listen.next(cachedHit)
        listen.error({ code: 'permission-denied' })
      })
      // Fire the scheduled reopen; the refusal lands right after it, as in
      // production, so no listen ever looks healthy.
      act(() => {
        jest.runOnlyPendingTimers()
      })
    }

    // 1 open + 8 retries. Before the fix this was 40 and still climbing.
    expect(mockListens).toHaveLength(9)
    expect(result.current.error).toBe(true)
    expect(result.current.data?.plan).toBe('pro')
  })
})
