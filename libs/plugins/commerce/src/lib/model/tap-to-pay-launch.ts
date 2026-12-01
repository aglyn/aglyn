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

/*==========================================
 * WHO IS TOLD THAT TAP TO PAY ON IPHONE IS HERE (AGL-4061).
 *
 * The launch email and push (`tap-to-pay-launch-emails.ts` in the email
 * library holds Apple's words) go to the people who can use Tap to Pay on
 * iPhone in Aglyn POS. Pure, so every rule is tested without Firestore; the
 * server (`server/tap-to-pay-launch.ts`) reads the facts and sends.
 *
 * A STORE can take Tap to Pay on iPhone when all of these hold:
 * - the store runs Commerce;
 * - its selling account can be charged (`stripeChargesEnabled` on the owner's
 *   profile, in this deployment's payment mode);
 * - it sells in US dollars: Tap to Pay on iPhone is offered in the United
 *   States, and the store currency is the nearest stored fact (the selling
 *   account's country is not stored);
 * - it has at least one register;
 * - the workspace is not locked for a ban, and is not the sign-up canary's.
 *
 * A PERSON of such a workspace is EMAILED when they are its owner or an
 * admin, or have opened a shift on one of its registers (the stored sign of
 * someone who has used the register; whether that was in Aglyn POS or the
 * console's register is not stored). Never a staff, disabled, canary or
 * `example.test` account, an address on the suppression list, or someone who
 * said No to product email.
 *
 * A person is PUSHED when they are one of the above (whatever their email
 * answer: the push follows the device's own permission) and have an Aglyn POS
 * install on an iPhone or iPad registered for push. Aglyn POS on Android and
 * on the Mac never receives it: Tap to Pay on iPhone is an iPhone feature.
 *
 * Each person is told once, whichever of their workspaces qualifies first:
 * the send records it on `users/{uid}` and a second run skips them.
 *=========================================*/

/** The deployment setting that says Tap to Pay on iPhone is released in Aglyn POS. */
export const TAP_TO_PAY_RELEASED_ENV = 'TAP_TO_PAY_IPHONE_RELEASED'

/** Whether the deployment says Tap to Pay on iPhone is released: exactly `true`. */
export function tapToPayReleased(env: Record<string, string | undefined>): boolean {
  return String(env[TAP_TO_PAY_RELEASED_ENV] ?? '').trim().toLowerCase() === 'true'
}

/** The `users/{uid}` field the launch records each person's sends on. */
export const TAP_TO_PAY_LAUNCH_FIELD = 'launchAnnouncements'
/** The key under it for this launch. */
export const TAP_TO_PAY_LAUNCH_RECORD = 'tapToPayIPhone'

/** The push's type: `MobilePushData.type`. */
export const TAP_TO_PAY_LAUNCH_PUSH_TYPE = 'commerce.tapToPayLaunch'

/** Where the push and the button go, under the store: Card readers, starting Set up Tap to Pay on iPhone. */
export const TAP_TO_PAY_SET_UP_PATH = '/products/pos?setUp=tapToPay'

/** A store's facts, as read. */
export interface TapToPayLaunchStore {
  orgId: string
  hostId: string
  orgName: string
  orgSlug: string
  /** The site's subdomain, which the console's routes are keyed by. */
  hostSlug: string
  commerceEnabled: boolean
  /** The selling account may be charged now. */
  chargesReady: boolean
  /** The store currency, upper case. */
  currency: string
  registers: number
  /** The workspace is locked for a ban. */
  banned: boolean
  canary: boolean
  /** Owner and admins. */
  managerUids: readonly string[]
  /** Everyone who opened a shift on one of its registers. */
  registerUids: readonly string[]
}

/** A person's facts, as read. */
export interface TapToPayLaunchPerson {
  uid: string
  email: string | null
  staff: boolean
  disabled: boolean
  /** Said No to product email. */
  declinedProductEmail: boolean
  /** On the suppression list (bounce, complaint, unsubscribe). */
  suppressed: boolean
  /** Live Aglyn POS installs on an iPhone or iPad registered for push. */
  posIosDevices: number
  /** When each was already sent, from their record. */
  emailedAtMs: number | null
  pushedAtMs: number | null
}

export type TapToPayStoreRefusal =
  | 'commerce-off'
  | 'not-charging'
  | 'not-us'
  | 'no-register'
  | 'banned'
  | 'canary'

export type TapToPayEmailSkip =
  | 'already-sent'
  | 'no-email'
  | 'test-account'
  | 'staff'
  | 'disabled'
  | 'declined-product-email'
  | 'suppressed'

export type TapToPayPushSkip = 'already-sent' | 'test-account' | 'staff' | 'disabled' | 'no-pos-iphone'

/** Why a store cannot take Tap to Pay on iPhone, or null when it can. */
export function tapToPayStoreRefusal(store: TapToPayLaunchStore): TapToPayStoreRefusal | null {
  if (store.canary) return 'canary'
  if (store.banned) return 'banned'
  if (!store.commerceEnabled) return 'commerce-off'
  if (!store.chargesReady) return 'not-charging'
  if (store.currency.toUpperCase() !== 'USD') return 'not-us'
  if (store.registers < 1) return 'no-register'
  return null
}

/** A test address: the reserved `.test` domain (seed and canary accounts), never a real mailbox. */
export function isTestAddress(email: string | null | undefined, isCanaryEmail: (email: string) => boolean): boolean {
  const value = String(email ?? '').trim().toLowerCase()
  if (!value) return false
  return value.endsWith('.test') || isCanaryEmail(value)
}

/** Why a person is not emailed, or null when they are. */
export function tapToPayEmailSkip(
  person: TapToPayLaunchPerson,
  isCanaryEmail: (email: string) => boolean,
): TapToPayEmailSkip | null {
  if (person.emailedAtMs !== null) return 'already-sent'
  if (!person.email) return 'no-email'
  if (isTestAddress(person.email, isCanaryEmail)) return 'test-account'
  if (person.staff) return 'staff'
  if (person.disabled) return 'disabled'
  if (person.declinedProductEmail) return 'declined-product-email'
  if (person.suppressed) return 'suppressed'
  return null
}

/** Why a person is not pushed, or null when they are. */
export function tapToPayPushSkip(
  person: TapToPayLaunchPerson,
  isCanaryEmail: (email: string) => boolean,
): TapToPayPushSkip | null {
  if (person.pushedAtMs !== null) return 'already-sent'
  if (isTestAddress(person.email, isCanaryEmail)) return 'test-account'
  if (person.staff) return 'staff'
  if (person.disabled) return 'disabled'
  if (person.posIosDevices < 1) return 'no-pos-iphone'
  return null
}

/** One person the launch reaches, about the first of their stores that qualifies. */
export interface TapToPayLaunchRecipient {
  uid: string
  store: TapToPayLaunchStore
  /** Whether they hold the store as its owner or an admin (else: they ran its register). */
  manager: boolean
}

export interface TapToPayLaunchPlan {
  stores: { eligible: number; refused: Partial<Record<TapToPayStoreRefusal, number>> }
  /** Everyone eligible, before the per-channel rules, in first-store order. */
  audience: TapToPayLaunchRecipient[]
  email: TapToPayLaunchRecipient[]
  push: TapToPayLaunchRecipient[]
  emailSkipped: Partial<Record<TapToPayEmailSkip, number>>
  pushSkipped: Partial<Record<TapToPayPushSkip, number>>
}

const count = <K extends string>(map: Partial<Record<K, number>>, key: K) => {
  map[key] = (map[key] ?? 0) + 1
}

/**
 * Who would be told what. Stores are taken in the order given and each
 * person once, about the first eligible store that names them.
 */
export function planTapToPayLaunch(
  stores: readonly TapToPayLaunchStore[],
  people: ReadonlyMap<string, TapToPayLaunchPerson>,
  isCanaryEmail: (email: string) => boolean,
): TapToPayLaunchPlan {
  const plan: TapToPayLaunchPlan = {
    stores: { eligible: 0, refused: {} },
    audience: [],
    email: [],
    push: [],
    emailSkipped: {},
    pushSkipped: {},
  }
  const seen = new Set<string>()
  for (const store of stores) {
    const refusal = tapToPayStoreRefusal(store)
    if (refusal) {
      count(plan.stores.refused, refusal)
      continue
    }
    plan.stores.eligible += 1
    const managers = new Set(store.managerUids)
    for (const uid of [...store.managerUids, ...store.registerUids]) {
      if (!uid || seen.has(uid)) continue
      const person = people.get(uid)
      if (!person) continue
      seen.add(uid)
      const recipient: TapToPayLaunchRecipient = { uid, store, manager: managers.has(uid) }
      plan.audience.push(recipient)
      const emailSkip = tapToPayEmailSkip(person, isCanaryEmail)
      if (emailSkip) count(plan.emailSkipped, emailSkip)
      else plan.email.push(recipient)
      const pushSkip = tapToPayPushSkip(person, isCanaryEmail)
      if (pushSkip) count(plan.pushSkipped, pushSkip)
      else plan.push.push(recipient)
    }
  }
  return plan
}

/** An address as a dry run may show it: the first letter and the domain. */
export function maskAddress(email: string | null | undefined): string {
  const value = String(email ?? '').trim()
  const at = value.lastIndexOf('@')
  if (at < 1) return '(none)'
  return `${value[0]}***${value.slice(at)}`
}
