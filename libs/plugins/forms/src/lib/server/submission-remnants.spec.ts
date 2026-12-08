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

import type { PluginApiRequest } from '@aglyn/aglyn/server'
import type { FormUploadCalls } from './form-uploads'
import { handleSubmissionFiles } from './submission-files'
import { removeSubmissionRemnants, sweepSubmissionRemnants } from './submission-remnants'
import { standInFirestore } from '../testing/stand-in-firestore'

/**
 * A deleted submission takes what was kept under it (AGL-4276): the Inbox's
 * sent replies live in a subcollection, and deleting a document never deletes
 * one. The orphaned-data audit found a reply left under a deleted submission.
 */

const GONE = 'hosts/site1/formSubmissions/gone'
const LIVE = 'hosts/site1/formSubmissions/live'
const REPLY = { to: 'jane@example.com', subject: 'Re: your message', message: 'Thanks!' }

function seed() {
  return standInFirestore({
    'hosts/site1': { orgId: 'org1', memberRoles: { member: 'viewer' } },
    [LIVE]: { orgId: 'org1', hostId: 'site1' },
    [`${LIVE}/replies/r1`]: REPLY,
    [`${GONE}/replies/r2`]: REPLY,
    [`${GONE}/replies/r3`]: REPLY,
    'forumThreads/t1/replies/r4': { body: 'A forum reply, not a submission’s.' },
  })
}

const at = (iso: string) => ({ nowMs: Date.parse(iso), deadlineMs: Number.MAX_SAFE_INTEGER })

describe('removing a deleted submission’s remnants', () => {
  it('deletes every subcollection under that submission and nothing else', async () => {
    const store = seed()
    expect(await removeSubmissionRemnants(store.firestore, 'site1', 'gone')).toBe(1)
    expect([...store.docs.keys()].filter((path) => path.startsWith(GONE))).toEqual([])
    expect(store.docs.has(`${LIVE}/replies/r1`)).toBe(true)
    expect(store.docs.has('forumThreads/t1/replies/r4')).toBe(true)
  })
})

describe('the Inbox’s release after a delete', () => {
  it('deletes the replies under the deleted submission, with its files', async () => {
    const store = seed()
    const calls: unknown[] = []
    const response = await handleSubmissionFiles(
      {
        verifyIdToken: async (token) => ({ uid: token }),
        firestore: () => store.firestore,
        uploads: async () => ({ removeAll: async (scope: unknown) => void calls.push(scope) }) as unknown as FormUploadCalls,
        orgMember: async () => null,
      },
      {
        method: 'POST',
        query: {},
        body: { action: 'release', hostId: 'site1', submissionId: 'gone' },
        headers: { authorization: 'Bearer member' },
        cookies: {},
        socket: {},
      } as unknown as PluginApiRequest,
    )
    expect(response).toEqual({ status: 200, body: { released: true } })
    expect(calls).toHaveLength(1)
    expect(store.docs.has(`${GONE}/replies/r2`)).toBe(false)
    expect(store.docs.has(`${LIVE}/replies/r1`)).toBe(true)
  })
})

describe('the daily sweep of what deleted submissions left', () => {
  it('removes the replies of a submission that is gone, and keeps a live one’s and a forum thread’s', async () => {
    const store = seed()
    expect(await sweepSubmissionRemnants(store.firestore, at('2026-12-08T04:00:05Z'))).toEqual({
      remnantSweep: true,
      remnantsRead: 4,
      remnantsRemoved: 1,
      remnantsFailed: 0,
    })
    expect(store.docs.has(`${GONE}/replies/r2`)).toBe(false)
    expect(store.docs.has(`${GONE}/replies/r3`)).toBe(false)
    expect(store.docs.has(`${LIVE}/replies/r1`)).toBe(true)
    expect(store.docs.has('forumThreads/t1/replies/r4')).toBe(true)
  })

  it('runs on the first tick of its hour only', async () => {
    const store = seed()
    expect(await sweepSubmissionRemnants(store.firestore, at('2026-12-08T04:15:00Z'))).toEqual({ remnantSweep: false })
    expect(await sweepSubmissionRemnants(store.firestore, at('2026-12-08T13:00:00Z'))).toEqual({ remnantSweep: false })
    expect(store.docs.has(`${GONE}/replies/r2`)).toBe(true)
  })
})
