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

import { buildRoute, Route } from '@aglyn/aglyn/app-utils/console-routes'
import { isSignupCanaryEmail, isSignupCanaryOrgSlug } from '@aglyn/aglyn/app-utils/health-report'
import { isAccountBanLockdownReason, normalizeOrgLockdown } from '@aglyn/aglyn/app-utils/lockdown'
import {
  isApnsDeviceToken,
  MOBILE_APP_BUNDLES,
  MOBILE_DEVICE_STALE_MS,
  MOBILE_DEVICES_COLLECTION,
  MOBILE_DEVICES_PER_USER,
  mobilePushData,
} from '@aglyn/aglyn/app-utils/notification-push'
import { notificationSound } from '@aglyn/aglyn/app-utils/notification-sounds'
import { readPlatformMarketingConsent } from '@aglyn/aglyn/app-utils/platform-marketing-consent'
import { isHostPluginEnabled } from '@aglyn/aglyn/server'
import {
  TAP_TO_PAY_APPLE_COPY,
  TAP_TO_PAY_LAUNCH_EMAIL_KEY,
  TAP_TO_PAY_LAUNCH_IMAGE_URL_ENV,
  TAP_TO_PAY_LAUNCH_SUBJECT,
  tapToPayLaunchEmailText,
  tapToPayLaunchMergeValues,
  type TapToPayLaunchEmailValues,
} from '@aglyn/shared-util-email'
import { merchantAccountReadiness } from '@aglyn/tenant-data-admin/server/payment-provider'
import type { PushMessage, PushTarget, PushTransport } from '@aglyn/tenant-data-admin/server/push-delivery'
import { BUNDLE_ID } from '../constants/bundle-common'
import { storeBaseCurrency } from '../model/commerce-currency'
import {
  maskAddress,
  planTapToPayLaunch,
  TAP_TO_PAY_LAUNCH_FIELD,
  TAP_TO_PAY_LAUNCH_PUSH_TYPE,
  TAP_TO_PAY_LAUNCH_RECORD,
  TAP_TO_PAY_SET_UP_PATH,
  tapToPayReleased,
  type TapToPayLaunchPerson,
  type TapToPayLaunchPlan,
  type TapToPayLaunchRecipient,
  type TapToPayLaunchStore,
} from '../model/tap-to-pay-launch'

/*==========================================
 * THE TAP TO PAY ON IPHONE LAUNCH, SENT ONCE (AGL-4061).
 *
 * Reads who can use Tap to Pay on iPhone (`model/tap-to-pay-launch.ts` holds
 * the rules), and either reports who would be told what (the DEFAULT: a dry
 * run sends nothing and writes nothing) or, asked to send and only once the
 * deployment says Tap to Pay on iPhone is released
 * (`TAP_TO_PAY_IPHONE_RELEASED=true`), sends Apple's launch email and push.
 *
 * Once per person, per channel: before a send the person's record on
 * `users/{uid}.launchAnnouncements.tapToPayIPhone` is claimed in a
 * transaction, and the send's time replaces the claim. A second run (or two
 * at once) finds the record and skips them. A failed send releases the claim,
 * so the next run tries again.
 *
 * The push goes straight to each person's Aglyn POS installs on an iPhone or
 * iPad (APNs, the `com.aglyn.pos` topic), never through the notification
 * fan-out: the fan-out would also reach the Aglyn app, and Aglyn POS on
 * Android and the Mac. Tapping it opens Card readers in Aglyn POS, starting
 * Set up Tap to Pay on iPhone (`commerce.tap-to-pay-link`).
 *
 * Never throws for one person: a failure is counted and the run goes on.
 *=========================================*/

/** Workspaces read per run. */
const MAX_ORGS = 5000
/** Registers read per store, and shifts per register, for who ran them. */
const MAX_REGISTERS = 50
const MAX_SHIFTS = 500
/** Sends per channel per run; a larger audience takes another run. */
export const TAP_TO_PAY_LAUNCH_BATCH = 200
/** A claim older than this was left by a run that died mid-send: it no longer holds. */
const CLAIM_TTL_MS = 15 * 60 * 1000
/** People shown in a report's sample. */
const SAMPLE = 10

type Db = any

export type TapToPayChannel = 'email' | 'push'

/** What the auth system says about one account. */
export interface TapToPayAuthUser {
  uid: string
  email: string | null
  disabled: boolean
  staff: boolean
}

export interface TapToPayLaunchDeps {
  db: Db
  /** The accounts, by uid; a uid it leaves out has no account. */
  authUsers: (uids: readonly string[]) => Promise<TapToPayAuthUser[]>
  isSuppressed: (email: string) => Promise<boolean>
  /** Whether a store owner's selling account may be charged now (its profile's fields). */
  chargesReady?: (profile: Record<string, unknown>) => boolean
  /** Renders and sends one email; true once it was accepted. */
  sendEmail?: (input: { to: string; orgId: string; values: TapToPayLaunchEmailValues }) => Promise<'sent' | 'deferred' | 'failed'>
  /** The APNs transport, or null where none is configured. */
  pushTransport?: () => Promise<PushTransport | null>
  consoleOrigin: string
  env: Record<string, string | undefined>
  now?: () => number
}

export interface TapToPayLaunchOptions {
  /** Send for real. Absent or false: a dry run. */
  send?: boolean
  channels?: readonly TapToPayChannel[]
  /** Sends per channel this run. */
  batch?: number
}

export interface TapToPayLaunchSampleRow {
  address: string
  role: 'owner or admin' | 'register'
  store: string
}

export interface TapToPayLaunchReport {
  dryRun: boolean
  released: boolean
  /** A send that was refused, and why; nothing was sent. */
  refused?: 'not-released'
  stores: TapToPayLaunchPlan['stores']
  audience: number
  email: { due: number; skipped: TapToPayLaunchPlan['emailSkipped']; sent: number; deferred: number; failed: number; sample: TapToPayLaunchSampleRow[] }
  push: {
    due: number
    skipped: TapToPayLaunchPlan['pushSkipped']
    sent: number
    failed: number
    /** Devices whose token APNs said is gone, forgotten. */
    pruned: number
    /** No APNs transport configured: nothing could be pushed. */
    unconfigured: boolean
    sample: TapToPayLaunchSampleRow[]
  }
  /** Still due after this run's batch: run again. */
  remaining: { email: number; push: number }
  /** Whether the email carries Apple's image (its hosted address is configured). */
  image: boolean
}

function ms(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const toMillis = (value as { toMillis?: () => number } | null)?.toMillis
  return typeof toMillis === 'function' ? toMillis.call(value) : null
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The launch record on a `users/{uid}` document. */
function launchRecord(data: Record<string, unknown> | undefined): Record<string, unknown> {
  const field = data?.[TAP_TO_PAY_LAUNCH_FIELD] as Record<string, unknown> | undefined
  const record = field?.[TAP_TO_PAY_LAUNCH_RECORD]
  return record && typeof record === 'object' ? (record as Record<string, unknown>) : {}
}

function defaultChargesReady(profile: Record<string, unknown>): boolean {
  return (
    merchantAccountReadiness({
      accountId: profile['stripeAccountId'],
      chargesEnabled: profile['stripeChargesEnabled'],
      accountLivemode: profile['stripeAccountLivemode'],
    } as never) === 'ready'
  )
}

/** Every workspace's stores, as the rules read them. */
export async function readTapToPayLaunchStores(deps: TapToPayLaunchDeps): Promise<TapToPayLaunchStore[]> {
  const { db } = deps
  const chargesReady = deps.chargesReady ?? defaultChargesReady
  const orgs = await db.collection('orgs').limit(MAX_ORGS).get()
  const stores: TapToPayLaunchStore[] = []
  for (const orgDoc of orgs.docs) {
    const org = (orgDoc.data() ?? {}) as Record<string, unknown>
    const hostIds = Object.keys((org['hosts'] as Record<string, unknown>) ?? {})
    if (!hostIds.length) continue
    const lock = normalizeOrgLockdown(org as never)
    const banned = Boolean(lock && isAccountBanLockdownReason(lock.reason))
    const orgSlug = text(org['slug'])
    const ownerUid = text(org['ownerUid'])
    const [profile, members] = await Promise.all([
      ownerUid ? db.collection('profiles').doc(ownerUid).get() : Promise.resolve(null),
      db.collection('orgs').doc(orgDoc.id).collection('members').get(),
    ])
    const ready = Boolean(profile?.exists && chargesReady((profile.data() ?? {}) as Record<string, unknown>))
    const managerUids = new Set<string>(ownerUid ? [ownerUid] : [])
    for (const member of members.docs) {
      const role = member.get('role')
      if (role === 'owner' || role === 'admin') managerUids.add(member.id)
    }
    for (const hostId of hostIds) {
      const hostRef = db.collection('hosts').doc(hostId)
      const [host, storeSettings, registers] = await Promise.all([
        hostRef.get(),
        hostRef.collection('settings').doc('store').get(),
        hostRef.collection('registers').limit(MAX_REGISTERS).get(),
      ])
      if (!host.exists) continue
      const hostData = (host.data() ?? {}) as Record<string, unknown>
      const registerUids = new Set<string>()
      for (const register of registers.docs) {
        const shifts = await register.ref.collection('shifts').limit(MAX_SHIFTS).get()
        for (const shift of shifts.docs) {
          const openedBy = text(shift.get('openedBy'))
          if (openedBy) registerUids.add(openedBy)
        }
      }
      stores.push({
        orgId: orgDoc.id,
        hostId,
        orgName: text(org['name']) || 'your workspace',
        orgSlug,
        hostSlug: text(hostData['subdomain']) || hostId,
        commerceEnabled: isHostPluginEnabled(org as never, hostData as never, BUNDLE_ID),
        chargesReady: ready,
        currency: storeBaseCurrency((storeSettings.exists ? storeSettings.data() : undefined) as never).toUpperCase(),
        registers: registers.size,
        banned,
        canary: isSignupCanaryOrgSlug(orgSlug),
        managerUids: [...managerUids],
        registerUids: [...registerUids],
      })
    }
  }
  return stores
}

/** Each person's facts, for the uids the eligible stores name. */
export async function readTapToPayLaunchPeople(
  uids: readonly string[],
  deps: TapToPayLaunchDeps,
): Promise<Map<string, TapToPayLaunchPerson>> {
  const { db } = deps
  const now = (deps.now ?? Date.now)()
  const people = new Map<string, TapToPayLaunchPerson>()
  const accounts = new Map((await deps.authUsers(uids)).map((user) => [user.uid, user]))
  for (const uid of uids) {
    const account = accounts.get(uid)
    if (!account) continue
    const userRef = db.collection('users').doc(uid)
    const [userDoc, devices] = await Promise.all([
      userRef.get(),
      userRef.collection(MOBILE_DEVICES_COLLECTION).where('app', '==', 'aglyn-pos').limit(MOBILE_DEVICES_PER_USER).get(),
    ])
    const data = (userDoc.exists ? userDoc.data() : undefined) as Record<string, unknown> | undefined
    const record = launchRecord(data)
    const posIosDevices = devices.docs.filter((device: any) => {
      if (device.get('platform') !== 'ios' || device.get('transport') !== 'apns') return false
      if (!isApnsDeviceToken(device.get('token'))) return false
      const seen = ms(device.get('lastSeen'))
      return seen === null || now - seen <= MOBILE_DEVICE_STALE_MS
    }).length
    const email = account.email
    people.set(uid, {
      uid,
      email,
      staff: account.staff,
      disabled: account.disabled,
      declinedProductEmail: readPlatformMarketingConsent((data ?? {}) as never).decision === 'declined',
      suppressed: email ? await deps.isSuppressed(email) : false,
      posIosDevices,
      emailedAtMs: ms(record['emailAtMs']),
      pushedAtMs: ms(record['pushAtMs']),
    })
  }
  return people
}

/** Where the button and the push open, for one store. */
export function tapToPayLaunchLink(store: TapToPayLaunchStore, origin: string): string {
  return `${origin}${buildRoute(Route.HOST_DASHBOARD, { orgSlug: store.orgSlug, host: store.hostSlug })}${TAP_TO_PAY_SET_UP_PATH}`
}

/**
 * Claims the person's record for one channel. False when it was already sent,
 * or another run holds a fresh claim.
 */
async function claim(db: Db, uid: string, channel: TapToPayChannel, now: number): Promise<boolean> {
  const ref = db.collection('users').doc(uid)
  return db.runTransaction(async (transaction: any) => {
    const snapshot = await transaction.get(ref)
    const record = launchRecord(snapshot.exists ? snapshot.data() : undefined)
    if (ms(record[`${channel}AtMs`]) !== null) return false
    const claimed = ms(record[`${channel}ClaimAtMs`])
    if (claimed !== null && now - claimed < CLAIM_TTL_MS) return false
    const next = { ...record, [`${channel}ClaimAtMs`]: now }
    transaction.set(ref, { [TAP_TO_PAY_LAUNCH_FIELD]: { [TAP_TO_PAY_LAUNCH_RECORD]: next } }, { merge: true })
    return true
  })
}

/** Settles a claim: the send's time on success, the claim released otherwise. */
async function settle(db: Db, uid: string, channel: TapToPayChannel, sentAtMs: number | null): Promise<void> {
  const ref = db.collection('users').doc(uid)
  await db.runTransaction(async (transaction: any) => {
    const snapshot = await transaction.get(ref)
    const record = { ...launchRecord(snapshot.exists ? snapshot.data() : undefined) }
    delete record[`${channel}ClaimAtMs`]
    if (sentAtMs !== null) record[`${channel}AtMs`] = sentAtMs
    transaction.set(ref, { [TAP_TO_PAY_LAUNCH_FIELD]: { [TAP_TO_PAY_LAUNCH_RECORD]: record } }, { merge: true })
  })
}

/** The push one person is sent. */
export function tapToPayLaunchPushMessage(recipient: TapToPayLaunchRecipient): PushMessage {
  return {
    title: TAP_TO_PAY_APPLE_COPY.push.title,
    body: TAP_TO_PAY_APPLE_COPY.push.body,
    data: mobilePushData({
      type: TAP_TO_PAY_LAUNCH_PUSH_TYPE,
      // Stored-link form (`/{hostId}/…`): each app rewrites it onto the store's console address (AGL-3911).
      link: `/${recipient.store.hostId}${TAP_TO_PAY_SET_UP_PATH}`,
      orgId: recipient.store.orgId,
      hostId: recipient.store.hostId,
      uid: recipient.uid,
    }),
    urgent: false,
  }
}

/** The person's live Aglyn POS installs on an iPhone or iPad, as push targets. */
async function posIosTargets(db: Db, uid: string, now: number): Promise<Array<{ target: PushTarget; ref: any }>> {
  const devices = await db
    .collection('users')
    .doc(uid)
    .collection(MOBILE_DEVICES_COLLECTION)
    .where('app', '==', 'aglyn-pos')
    .limit(MOBILE_DEVICES_PER_USER)
    .get()
  const seen = new Set<string>()
  const targets: Array<{ target: PushTarget; ref: any }> = []
  for (const device of devices.docs) {
    const token = device.get('token')
    if (device.get('platform') !== 'ios' || device.get('transport') !== 'apns' || !isApnsDeviceToken(token)) continue
    const lastSeen = ms(device.get('lastSeen'))
    if (lastSeen !== null && now - lastSeen > MOBILE_DEVICE_STALE_MS) continue
    if (seen.has(token)) continue
    seen.add(token)
    const environment = device.get('apnsEnvironment')
    targets.push({
      ref: device.ref,
      target: {
        token,
        app: 'aglyn-pos',
        topic: MOBILE_APP_BUNDLES['aglyn-pos'],
        sound: notificationSound(undefined),
        ...(environment === 'sandbox' || environment === 'production' ? { apnsEnvironment: environment } : {}),
      },
    })
  }
  return targets
}

const sample = (recipients: readonly TapToPayLaunchRecipient[], people: ReadonlyMap<string, TapToPayLaunchPerson>) =>
  recipients.slice(0, SAMPLE).map(
    (recipient): TapToPayLaunchSampleRow => ({
      address: maskAddress(people.get(recipient.uid)?.email),
      role: recipient.manager ? 'owner or admin' : 'register',
      store: recipient.store.hostId,
    }),
  )

/**
 * The launch: a dry run unless `send` is set, and a send refused unless the
 * deployment says Tap to Pay on iPhone is released.
 */
export async function runTapToPayLaunch(
  options: TapToPayLaunchOptions,
  deps: TapToPayLaunchDeps,
): Promise<TapToPayLaunchReport> {
  const now = deps.now ?? Date.now
  const released = tapToPayReleased(deps.env)
  const send = options.send === true
  const channels = new Set<TapToPayChannel>(options.channels?.length ? options.channels : ['email', 'push'])
  const batch = Math.max(1, Math.min(options.batch ?? TAP_TO_PAY_LAUNCH_BATCH, TAP_TO_PAY_LAUNCH_BATCH))
  const imageUrl = text(deps.env[TAP_TO_PAY_LAUNCH_IMAGE_URL_ENV]) || null

  const stores = await readTapToPayLaunchStores(deps)
  const uids = new Set<string>()
  for (const store of stores) for (const uid of [...store.managerUids, ...store.registerUids]) uids.add(uid)
  const people = await readTapToPayLaunchPeople([...uids], deps)
  const plan = planTapToPayLaunch(stores, people, isSignupCanaryEmail)

  const report: TapToPayLaunchReport = {
    dryRun: !send,
    released,
    stores: plan.stores,
    audience: plan.audience.length,
    email: {
      due: channels.has('email') ? plan.email.length : 0,
      skipped: plan.emailSkipped,
      sent: 0,
      deferred: 0,
      failed: 0,
      sample: channels.has('email') ? sample(plan.email, people) : [],
    },
    push: {
      due: channels.has('push') ? plan.push.length : 0,
      skipped: plan.pushSkipped,
      sent: 0,
      failed: 0,
      pruned: 0,
      unconfigured: false,
      sample: channels.has('push') ? sample(plan.push, people) : [],
    },
    remaining: { email: 0, push: 0 },
    image: Boolean(imageUrl && tapToPayLaunchMergeValues({ orgName: '', ctaUrl: '', preferencesUrl: '', imageUrl })['ttp.heroHtml']),
  }
  if (!send) return report
  if (!released) return { ...report, refused: 'not-released' }

  const preferencesUrl = `${deps.consoleOrigin}${buildRoute(Route.MANAGE_USER_EMAILS)}`

  if (channels.has('email') && deps.sendEmail) {
    const due = plan.email.slice(0, batch)
    report.remaining.email = plan.email.length - due.length
    for (const recipient of due) {
      const person = people.get(recipient.uid)
      if (!person?.email) continue
      try {
        if (!(await claim(deps.db, recipient.uid, 'email', now()))) continue
        const outcome = await deps
          .sendEmail({
            to: person.email,
            orgId: recipient.store.orgId,
            values: {
              orgName: recipient.store.orgName,
              ctaUrl: tapToPayLaunchLink(recipient.store, deps.consoleOrigin),
              preferencesUrl,
              imageUrl,
            },
          })
          .catch(() => 'failed' as const)
        await settle(deps.db, recipient.uid, 'email', outcome === 'sent' ? now() : null)
        report.email[outcome] += 1
      } catch (error) {
        console.error('[tap-to-pay-launch] an email could not be sent', error)
        report.email.failed += 1
      }
    }
  }

  if (channels.has('push') && deps.pushTransport && plan.push.length) {
    const transport = await deps.pushTransport().catch(() => null)
    if (!transport) {
      report.push.unconfigured = true
      report.remaining.push = plan.push.length
    } else {
      const due = plan.push.slice(0, batch)
      report.remaining.push = plan.push.length - due.length
      for (const recipient of due) {
        try {
          if (!(await claim(deps.db, recipient.uid, 'push', now()))) continue
          const targets = await posIosTargets(deps.db, recipient.uid, now())
          const outcomes = targets.length
            ? await transport.send(
                targets.map((entry) => entry.target),
                tapToPayLaunchPushMessage(recipient),
              ).catch(() => targets.map(() => 'failed' as const))
            : []
          for (const [index, outcome] of outcomes.entries()) {
            if (outcome === 'prune') {
              await targets[index]?.ref.delete().catch(() => undefined)
              report.push.pruned += 1
            }
          }
          const delivered = outcomes.includes('sent')
          await settle(deps.db, recipient.uid, 'push', delivered ? now() : null)
          if (delivered) report.push.sent += 1
          else report.push.failed += 1
        } catch (error) {
          console.error('[tap-to-pay-launch] a push could not be sent', error)
          report.push.failed += 1
        }
      }
    }
  }
  return report
}

/** The plain-text fallback and subject one email is sent with when a render produces nothing. */
export function tapToPayLaunchFallback(values: TapToPayLaunchEmailValues): { subject: string; text: string } {
  return { subject: TAP_TO_PAY_LAUNCH_SUBJECT, text: tapToPayLaunchEmailText(values) }
}

export { TAP_TO_PAY_LAUNCH_EMAIL_KEY }
