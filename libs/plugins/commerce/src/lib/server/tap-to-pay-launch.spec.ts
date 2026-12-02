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

import {
  TAP_TO_PAY_APPLE_COPY,
  TAP_TO_PAY_LAUNCH_EMAIL_KEY,
  tapToPayLaunchMergeValues,
} from '@aglyn/shared-util-email'
import { renderSystemEmail } from '@aglyn/tenant-data-admin/server/render-system-email'
import {
  appReceivesPush,
  POS_PUSH_TYPES,
  type PushMessage,
  type PushTarget,
} from '@aglyn/tenant-data-admin/server/push-delivery'
import { TAP_TO_PAY_LAUNCH_PUSH_TYPE } from '../model/tap-to-pay-launch'
import { MemoryFirestore } from '../testing/memory-firestore'
import { runTapToPayLaunch, type TapToPayLaunchDeps } from './tap-to-pay-launch'

// The renderer reads the staff design through this module: no design is published, so the catalog's copy renders.
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const missing = { exists: false, get: () => undefined }
  const doc = () => ({ get: async () => missing, collection: () => ({ doc }) })
  const firebaseAdmin = { app: () => ({ firestore: () => ({ collection: () => ({ doc }) }) }) }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})
jest.mock('@aglyn/tenant-data-admin/server/platform-marketing-consent', () => ({
  platformMarketingHostId: () => null,
}))

const NOW = Date.UTC(2026, 11, 1, 15)
const TOKEN = (letter: string) => letter.repeat(64)
const ORIGIN = 'https://console.example.test'

/** Two workspaces: a US store with a register, and a Canadian one. */
function fixture(): MemoryFirestore {
  const db = new MemoryFirestore()
  const put = (path: string, data: Record<string, unknown>) => db.write(path, data)
  put('orgs/org-1', { name: 'Acme Builders', slug: 'acme', ownerUid: 'owner', enabledPlugins: ['commerce'], hosts: { 'host-1': true } })
  put('orgs/org-1/members/owner', { role: 'owner' })
  put('orgs/org-1/members/admin', { role: 'admin' })
  put('orgs/org-1/members/viewer', { role: 'member' })
  put('profiles/owner', { stripeAccountId: 'acct_1', stripeChargesEnabled: true })
  put('hosts/host-1', { subdomain: 'shop' })
  put('hosts/host-1/settings/store', { currency: 'usd' })
  put('hosts/host-1/registers/r1', { name: 'Front counter' })
  put('hosts/host-1/registers/r1/shifts/s1', { openedBy: 'cashier', status: 'closed' })
  put('hosts/host-1/registers/r1/shifts/s2', { openedBy: 'tester', status: 'closed' })
  // Aglyn POS on an iPhone, on Android, and the Aglyn app on an iPhone.
  put('users/owner/devices/d1', { app: 'aglyn-pos', platform: 'ios', transport: 'apns', token: TOKEN('a'), apnsEnvironment: 'production', lastSeen: NOW })
  put('users/cashier/devices/d2', { app: 'aglyn-pos', platform: 'android', transport: 'fcm', token: 'f'.repeat(140), lastSeen: NOW })
  put('users/admin/devices/d3', { app: 'aglyn', platform: 'ios', transport: 'apns', token: TOKEN('c'), lastSeen: NOW })
  put('users/viewer', {})
  put('orgs/org-2', { name: 'Maple Goods', slug: 'maple', ownerUid: 'other', enabledPlugins: ['commerce'], hosts: { 'host-2': true } })
  put('profiles/other', { stripeAccountId: 'acct_2', stripeChargesEnabled: true })
  put('hosts/host-2', { subdomain: 'maple' })
  put('hosts/host-2/settings/store', { currency: 'CAD' })
  put('hosts/host-2/registers/r2', { name: 'Till' })
  return db
}

const ACCOUNTS: Record<string, { email: string; staff?: boolean }> = {
  owner: { email: 'owner@example.com' },
  admin: { email: 'admin@example.com' },
  cashier: { email: 'cashier@example.com' },
  tester: { email: 'tester@example.test' },
  viewer: { email: 'viewer@example.com' },
  other: { email: 'other@example.com' },
}

function harness(env: Record<string, string | undefined>, db = fixture()) {
  const emails: Array<{ to: string; values: Record<string, unknown> }> = []
  const pushes: Array<{ targets: PushTarget[]; message: PushMessage }> = []
  const deps: TapToPayLaunchDeps = {
    db,
    authUsers: async (uids) =>
      uids.filter((uid) => ACCOUNTS[uid]).map((uid) => ({ uid, email: ACCOUNTS[uid]!.email, disabled: false, staff: false })),
    isSuppressed: async () => false,
    chargesReady: (profile) => profile['stripeChargesEnabled'] === true,
    sendEmail: async ({ to, values }) => {
      emails.push({ to, values: values as never })
      return 'sent'
    },
    pushTransport: async () => ({
      send: async (targets: readonly PushTarget[], message: PushMessage) => {
        pushes.push({ targets: [...targets], message })
        return targets.map(() => 'sent' as const)
      },
    }),
    consoleOrigin: ORIGIN,
    env,
    now: () => NOW,
  }
  return { db, deps, emails, pushes }
}

describe('the Tap to Pay on iPhone launch run (AGL-4061)', () => {
  it('is a dry run by default: it reports who would be told and sends and writes nothing', async () => {
    const { db, deps, emails, pushes } = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })
    const before = JSON.stringify([...db.docs.entries()])
    const report = await runTapToPayLaunch({}, deps)
    expect(report.dryRun).toBe(true)
    expect(report.stores).toEqual({ eligible: 1, refused: { 'not-us': 1 } })
    expect(report.email.due).toBe(3)
    expect(report.email.skipped).toEqual({ 'test-account': 1 })
    expect(report.email.sample.map((row) => [row.address, row.role])).toEqual([
      ['o***@example.com', 'owner or admin'],
      ['a***@example.com', 'owner or admin'],
      ['c***@example.com', 'register'],
    ])
    expect(report.push.due).toBe(1)
    expect(report.image).toBe(false)
    expect(emails).toEqual([])
    expect(pushes).toEqual([])
    expect(JSON.stringify([...db.docs.entries()])).toBe(before)
  })

  it('refuses to send until the deployment says Tap to Pay on iPhone is released', async () => {
    for (const env of [{}, { TAP_TO_PAY_IPHONE_RELEASED: 'false' }, { TAP_TO_PAY_IPHONE_RELEASED: '1' }]) {
      const { db, deps, emails, pushes } = harness(env)
      const before = JSON.stringify([...db.docs.entries()])
      const report = await runTapToPayLaunch({ send: true }, deps)
      expect(report.refused).toBe('not-released')
      expect(emails).toEqual([])
      expect(pushes).toEqual([])
      expect(JSON.stringify([...db.docs.entries()])).toBe(before)
    }
  })

  it('sends once to each person, and a second run sends nothing', async () => {
    const { db, deps, emails, pushes } = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })
    const first = await runTapToPayLaunch({ send: true }, deps)
    expect(first.email).toMatchObject({ sent: 3, failed: 0, deferred: 0 })
    expect(first.push).toMatchObject({ sent: 1, failed: 0 })
    expect(emails.map((entry) => entry.to)).toEqual(['owner@example.com', 'admin@example.com', 'cashier@example.com'])
    expect(db.read('users/owner')?.['launchAnnouncements']).toEqual({ tapToPayIPhone: { emailAtMs: NOW, pushAtMs: NOW } })
    expect(db.read('users/cashier')?.['launchAnnouncements']).toEqual({ tapToPayIPhone: { emailAtMs: NOW } })

    const second = await runTapToPayLaunch({ send: true }, deps)
    expect(second.email).toMatchObject({ due: 0, sent: 0 })
    expect(second.email.skipped).toMatchObject({ 'already-sent': 3 })
    expect(second.push).toMatchObject({ due: 0, sent: 0 })
    expect(emails).toHaveLength(3)
    expect(pushes).toHaveLength(1)
  })

  it('never sends twice when two runs start at once', async () => {
    const db = fixture()
    const a = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' }, db)
    const b = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' }, db)
    await Promise.all([runTapToPayLaunch({ send: true }, a.deps), runTapToPayLaunch({ send: true }, b.deps)])
    expect([...a.emails, ...b.emails].map((entry) => entry.to).sort()).toEqual([
      'admin@example.com',
      'cashier@example.com',
      'owner@example.com',
    ])
    expect(a.pushes.length + b.pushes.length).toBe(1)
  })

  it('leaves a failed email unrecorded, so the next run tries again', async () => {
    const { db, deps } = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })
    const failing = { ...deps, sendEmail: async () => 'failed' as const }
    const report = await runTapToPayLaunch({ send: true, channels: ['email'] }, failing)
    expect(report.email).toMatchObject({ sent: 0, failed: 3 })
    expect(db.read('users/owner')?.['launchAnnouncements']).toEqual({ tapToPayIPhone: {} })
    const retry = await runTapToPayLaunch({ send: true, channels: ['email'] }, deps)
    expect(retry.email.sent).toBe(3)
  })

  it('pushes Apple’s words to Aglyn POS on an iPhone only, opening Card readers on the store', async () => {
    const { deps, pushes } = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })
    await runTapToPayLaunch({ send: true, channels: ['push'] }, deps)
    expect(pushes).toHaveLength(1)
    const [push] = pushes
    expect(push?.targets).toEqual([
      expect.objectContaining({ token: TOKEN('a'), app: 'aglyn-pos', topic: 'com.aglyn.pos', apnsEnvironment: 'production' }),
    ])
    expect(push?.message).toEqual({
      title: TAP_TO_PAY_APPLE_COPY.push.title,
      body: TAP_TO_PAY_APPLE_COPY.push.body,
      data: {
        type: 'commerce.tapToPayLaunch',
        link: '/host-1/products/pos?setUp=tapToPay',
        orgId: 'org-1',
        hostId: 'host-1',
        uid: 'owner',
      },
      urgent: false,
    })
  })

  it('is the one type the server lets through to Aglyn POS', () => {
    expect([...POS_PUSH_TYPES]).toEqual([TAP_TO_PAY_LAUNCH_PUSH_TYPE])
    expect(appReceivesPush('aglyn-pos', TAP_TO_PAY_LAUNCH_PUSH_TYPE)).toBe(true)
  })

  it('sends nothing by push, and says so, where no APNs transport is configured', async () => {
    const { deps } = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })
    const report = await runTapToPayLaunch({ send: true, channels: ['push'] }, { ...deps, pushTransport: async () => null })
    expect(report.push).toMatchObject({ unconfigured: true, sent: 0 })
    expect(report.remaining.push).toBe(1)
  })

  it('sends a batch at a time and reports what remains', async () => {
    const { deps, emails } = harness({ TAP_TO_PAY_IPHONE_RELEASED: 'true' })
    const report = await runTapToPayLaunch({ send: true, channels: ['email'], batch: 2 }, deps)
    expect(report.email.sent).toBe(2)
    expect(report.remaining.email).toBe(1)
    expect(emails).toHaveLength(2)
  })

  it('links the button to the store’s Point of sale page, which opens Card readers in Aglyn POS', async () => {
    const { deps, emails } = harness({
      TAP_TO_PAY_IPHONE_RELEASED: 'true',
      TAP_TO_PAY_LAUNCH_IMAGE_URL: 'https://cdn.example.test/tap-to-pay-launch.jpg',
    })
    const report = await runTapToPayLaunch({ send: true, channels: ['email'] }, deps)
    expect(report.image).toBe(true)
    expect(emails[0]?.values).toEqual({
      orgName: 'Acme Builders',
      ctaUrl: `${ORIGIN}/acme/hosts/shop/products/pos?setUp=tapToPay`,
      preferencesUrl: `${ORIGIN}/manage/user/emails`,
      imageUrl: 'https://cdn.example.test/tap-to-pay-launch.jpg',
    })
  })
})

describe('the launch email, rendered (AGL-4061)', () => {
  const values = {
    orgName: 'Acme Builders',
    ctaUrl: `${ORIGIN}/acme/hosts/shop/products/pos?setUp=tapToPay`,
    preferencesUrl: `${ORIGIN}/manage/user/emails`,
  }

  it('renders Apple’s Launch email, complete without Apple’s image', async () => {
    const rendered = await renderSystemEmail(TAP_TO_PAY_LAUNCH_EMAIL_KEY, tapToPayLaunchMergeValues(values))
    expect(rendered?.source).toBe('default')
    expect(rendered?.subject).toBe('Tap to Pay on iPhone is now available with Aglyn POS')
    const html = rendered?.html ?? ''
    const text = rendered?.text ?? ''
    expect(html).toContain(TAP_TO_PAY_APPLE_COPY.subheadline)
    expect(html).toContain(values.ctaUrl.replace(/&/g, '&amp;'))
    expect(html).not.toContain('<img src="https://cdn')
    expect(html).not.toMatch(/\{\{|&amp;nbsp;|&amp;amp;/)
    for (const words of [
      TAP_TO_PAY_APPLE_COPY.name,
      TAP_TO_PAY_APPLE_COPY.cta,
      ...TAP_TO_PAY_APPLE_COPY.tiles.flatMap((tile) => [tile.heading, tile.body]),
      TAP_TO_PAY_APPLE_COPY.termsApply,
      TAP_TO_PAY_APPLE_COPY.fullDisclaimer,
      TAP_TO_PAY_APPLE_COPY.applePayDisclaimer,
      TAP_TO_PAY_APPLE_COPY.storeAndForwardDisclaimer,
    ]) {
      expect(text).toContain(words)
    }
    expect(text).not.toContain(TAP_TO_PAY_APPLE_COPY.contactlessIndicatorDisclaimer)
    expect(text).toContain(values.preferencesUrl)
  })

  it('shows Apple’s image, and its disclaimer, when the hosted address is configured', async () => {
    const rendered = await renderSystemEmail(
      TAP_TO_PAY_LAUNCH_EMAIL_KEY,
      tapToPayLaunchMergeValues({ ...values, imageUrl: 'https://cdn.example.test/tap-to-pay-launch.jpg' }),
    )
    expect(rendered?.html).toContain('src="https://cdn.example.test/tap-to-pay-launch.jpg"')
    expect(rendered?.text).toContain(TAP_TO_PAY_APPLE_COPY.contactlessIndicatorDisclaimer)
  })
})
