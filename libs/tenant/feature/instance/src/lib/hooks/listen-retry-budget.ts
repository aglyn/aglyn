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
 * How long a listen must stay open without an error before its next failure
 * counts as a fresh outage rather than one more attempt at the last one.
 */
export const HEALTHY_LISTEN_MS = 30_000

/**
 * The retry budget of a hand-written `onSnapshot` loop.
 *
 * The shared listener hooks keep their own streak (`firestore-denial-reporter`);
 * this is for the few
 * listeners that call `onSnapshot` directly and resubscribe from their error
 * callback (the console's org scope and host memberships, `useConfirmedDoc`).
 * Each of those used to zero its attempt counter in the snapshot callback, and
 * under `persistentLocalCache` every resubscribe is answered FROM CACHE before
 * the server refuses it — so the counter went back to zero on every cycle, the
 * budget was never spent, and a refused session re-asked every 400ms for as
 * long as the tab stayed open. One such tab put ~350 refused rules evaluations
 * a minute on the bill for 40 minutes on 2026-12-07 (the AGL-2949 alert).
 *
 * What re-arms the budget instead is evidence that the listen actually worked:
 * a snapshot the SERVER answered, or a listen that stayed open for
 * {@link HEALTHY_LISTEN_MS} before it failed. A listen that worked and later
 * dies is still a fresh outage, not attempt seven of the last one.
 */
export interface ListenRetryBudget {
  /** Call as the listen is (re)opened. */
  opened(): void
  /** Call from the snapshot callback with `snapshot.metadata.fromCache`. */
  answered(fromCache: boolean): void
  /**
   * Call from the error callback. Returns how many retries this outage had
   * already used before this failure (0 for the first), and counts this one.
   */
  spend(): number
}

export function createListenRetryBudget(
  now: () => number = () => Date.now(),
): ListenRetryBudget {
  let spent = 0
  let openedAt: number | null = null
  return {
    opened() {
      openedAt = now()
    },
    answered(fromCache) {
      if (!fromCache) spent = 0
    },
    spend() {
      if (openedAt !== null && now() - openedAt >= HEALTHY_LISTEN_MS) spent = 0
      const used = spent
      spent += 1
      return used
    },
  }
}
