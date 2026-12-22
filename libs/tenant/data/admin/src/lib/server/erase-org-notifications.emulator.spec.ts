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
 * Erasing a workspace takes the notifications about it, in every inbox
 * (AGL-4336).
 *
 * The workspace twin of `erase-host-notifications.emulator.spec.ts`. A
 * workspace notice ("Invited … to <workspace>", "… took over <workspace>")
 * names it in `orgId` with no `hostId`, so the site sweep never reached it,
 * and the 2026-12-21 orphan audit found two outliving an erased workspace.
 * The handoff notice sits in a FORMER owner's inbox, on no roster, which is
 * why the sweep is a collection-group query. Each assertion has a bystander
 * twin: another workspace's notice, and a notice with no workspace at all.
 *
 * Skipped unless FIRESTORE_EMULATOR_HOST is set. Start the emulator
 * (`npm run firebase:emulate`), then:
 *
 *   FIRESTORE_EMULATOR_HOST=localhost:8082 \
 *     npx jest -c libs/tenant/data/admin/jest.config.ts \
 *       --testPathPatterns erase-org-notifications.emulator
 */

import { getApps, initializeApp } from 'firebase-admin/app'
import { Timestamp, getFirestore, type Firestore } from 'firebase-admin/firestore'
import { standInRequiredOrgErasersForTests } from '@aglyn/aglyn/plugin-manager/plugin-org-erasure'

const EMULATED = Boolean(process.env.FIRESTORE_EMULATOR_HOST)

// Before any module reads them: nothing here may reach Vercel or Stripe.
delete process.env.STRIPE_SECRET_KEY
delete process.env.VERCEL_TOKEN
delete process.env.VERCEL_CONSOLE_PROJECT_ID

if (EMULATED && !getApps().length) {
  initializeApp({ projectId: 'aglyn-main' })
}

/** No Storage emulator, and the default app holds a production credential. */
jest.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      file: () => ({ save: async () => undefined }),
      deleteFiles: async () => undefined,
    }),
  }),
}))

const ORG_ID = 'e2e-erase-org-notifs-org'
const OTHER_ORG_ID = 'e2e-erase-org-notifs-bystander'
/** On the roster when the erasure runs. */
const MEMBER_UID = 'e2e-erase-org-notifs-member'
/** Handed the workspace off and left: on no roster. */
const FORMER_UID = 'e2e-erase-org-notifs-former'

const describeEmulated = EMULATED ? describe : describe.skip

beforeAll(() => standInRequiredOrgErasersForTests())

describeEmulated('erasing a workspace takes the notifications about it (AGL-4336)', () => {
  let db: Firestore
  let erase: typeof import('./erase')

  const cleanup = async () => {
    for (const orgId of [ORG_ID, OTHER_ORG_ID]) {
      await db.recursiveDelete(db.collection('orgs').doc(orgId))
    }
    for (const uid of [MEMBER_UID, FORMER_UID]) {
      await db.recursiveDelete(db.collection('users').doc(uid))
    }
  }

  beforeAll(async () => {
    db = getFirestore()
    erase = await import('./erase')
    await cleanup()
  }, 120_000)

  afterAll(async () => {
    if (EMULATED) await cleanup()
  }, 120_000)

  it('removes them from current and former members, and nothing else', async () => {
    // The hold must have elapsed, or `eraseOrg` skips and every assertion
    // below passes for the wrong reason.
    await db.collection('orgs').doc(ORG_ID).set({
      name: 'Notifications Fixture',
      erasureRequestedAt: Timestamp.fromMillis(Date.now() - erase.ERASURE_HOLD_MS - 60_000),
    })
    await db.collection('orgs').doc(ORG_ID).collection('members').doc(MEMBER_UID).set({ role: 'owner' })
    await db.collection('orgs').doc(OTHER_ORG_ID).set({ name: 'Bystander' })

    const member = db.collection('users').doc(MEMBER_UID).collection('notifications')
    const former = db.collection('users').doc(FORMER_UID).collection('notifications')
    await member.doc('took-over').set({ type: 'team.invite', orgId: ORG_ID, link: '/fixture/team' })
    await former.doc('invited').set({ type: 'team.invite', orgId: ORG_ID, link: '/fixture/team' })
    await member.doc('bystander').set({ type: 'team.invite', orgId: OTHER_ORG_ID })
    await former.doc('no-workspace').set({ type: 'account.notice' })

    const plan = await erase.eraseOrg(ORG_ID, { dryRun: true })
    expect(plan.notifications).toBe(2)
    expect((await member.doc('took-over').get()).exists).toBe(true)

    const result = await erase.eraseOrg(ORG_ID)
    expect(result.ok).toBe(true)
    expect(result.notifications).toBe(2)

    expect((await member.doc('took-over').get()).exists).toBe(false)
    expect((await former.doc('invited').get()).exists).toBe(false)
    expect((await member.doc('bystander').get()).exists).toBe(true)
    expect((await former.doc('no-workspace').get()).exists).toBe(true)
  }, 120_000)
})
