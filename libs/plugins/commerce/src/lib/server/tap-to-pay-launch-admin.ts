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

import { platformConsoleOrigin } from '@aglyn/aglyn/app-utils/platform-brand'
import { pluginRequestFromWeb } from '@aglyn/aglyn/server'
import { sendEmail, TAP_TO_PAY_LAUNCH_EMAIL_KEY, tapToPayLaunchMergeValues } from '@aglyn/shared-util-email'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  isEmailSuppressed,
  isImpersonationSession,
  meterPlatformEmail,
} from '@aglyn/tenant-data-admin'
import { addAdminAudit } from '@aglyn/tenant-data-admin/server/admin-audit-write'
import { invalidIdTokenResponse } from '@aglyn/tenant-data-admin/server/id-token-refusal'
import {
  orgSystemEmailBrand,
  renderSystemEmailContent,
  type SystemEmailBrand,
} from '@aglyn/tenant-data-admin/server/render-system-email'
import {
  runTapToPayLaunch,
  tapToPayLaunchFallback,
  type TapToPayAuthUser,
  type TapToPayChannel,
  type TapToPayLaunchDeps,
} from './tap-to-pay-launch'

/*==========================================
 * `/api/commerce/admin/tap-to-pay-launch` (AGL-4061): the staff door for
 * Apple's Tap to Pay on iPhone launch email and push.
 *
 *   GET   the dry run: who would be told what (counts, and a sample with
 *         each address masked), sending and writing nothing. Any staff role.
 *   POST  `{ "send": false }` or no body: the same dry run.
 *         `{ "send": true, "reason": "…", "channels": ["email","push"] }`:
 *         sends, `super` staff only, and only once the deployment says Tap
 *         to Pay on iPhone is released (`TAP_TO_PAY_IPHONE_RELEASED=true`;
 *         409 otherwise). Each person once per channel; a run sends up to
 *         200 per channel and reports what remains, so it is run again until
 *         `remaining` is zero. Every send is an `adminAudit` row.
 *
 * The rules and the sending are `tap-to-pay-launch.ts`; this file is the
 * door. The operator's note is `docs/TAP_TO_PAY_LAUNCH.md`.
 *=========================================*/

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

const CHANNELS: readonly TapToPayChannel[] = ['email', 'push']

/** The auth system's answer for each uid, 100 at a time. */
async function authUsers(uids: readonly string[]): Promise<TapToPayAuthUser[]> {
  const auth = firebaseAdmin.app().auth()
  const users: TapToPayAuthUser[] = []
  for (let index = 0; index < uids.length; index += 100) {
    const result = await auth.getUsers(uids.slice(index, index + 100).map((uid) => ({ uid })))
    for (const user of result.users) {
      users.push({
        uid: user.uid,
        email: user.email ?? null,
        disabled: user.disabled,
        staff: Boolean(user.customClaims?.['staff']),
      })
    }
  }
  return users
}

/** The deployment's dependencies; the send halves only for a send. */
function launchDeps(send: boolean): TapToPayLaunchDeps {
  const firestore = firebaseAdmin.app().firestore()
  const brands = new Map<string, Promise<SystemEmailBrand>>()
  const brandFor = (orgId: string) => {
    if (!brands.has(orgId)) brands.set(orgId, orgSystemEmailBrand(orgId))
    return brands.get(orgId) as Promise<SystemEmailBrand>
  }
  return {
    db: firestore,
    authUsers,
    isSuppressed: (email) => isEmailSuppressed(email),
    consoleOrigin: platformConsoleOrigin(),
    env: process.env,
    ...(send
      ? {
          sendEmail: async ({ to, orgId, values }) => {
            const brand = await brandFor(orgId)
            const content = await renderSystemEmailContent(
              TAP_TO_PAY_LAUNCH_EMAIL_KEY,
              tapToPayLaunchMergeValues(values),
              brand,
              tapToPayLaunchFallback(values),
            )
            const result = await sendEmail({
              to,
              ...content,
              ...(brand.fromName ? { fromName: brand.fromName } : {}),
              context: TAP_TO_PAY_LAUNCH_EMAIL_KEY,
              priority: 'bulk',
              headers: { 'List-Unsubscribe': `<${values.preferencesUrl}>` },
            })
            if (result.sent) {
              await meterPlatformEmail().catch(() => undefined)
              return 'sent'
            }
            const reason = (result as { reason?: string }).reason
            return reason === 'rate-limited' || reason === 'frequency-capped' ? 'deferred' : 'failed'
          },
          pushTransport: async () =>
            (await import('@aglyn/tenant-data-admin/server/push-apns')).apnsTransport(),
        }
      : {}),
  }
}

async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : undefined
  if (!idToken) return json({ error: 'Unauthenticated' }, 401)
  if (method !== 'GET' && method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) return emailUnverifiedResponse()
    if (!decoded['staff']) return json({ error: 'Staff only' }, 403)
    // A missing role claim reads as the least one, never as super.
    const role = String(decoded['staffRole'] ?? 'support')

    const input = (method === 'POST' ? (body ?? {}) : {}) as Record<string, unknown>
    if (input['send'] !== undefined && typeof input['send'] !== 'boolean') {
      return json({ error: 'send must be true or false' }, 400)
    }
    const send = input['send'] === true
    const requested = input['channels']
    if (requested !== undefined && (!Array.isArray(requested) || requested.some((c) => !CHANNELS.includes(c)))) {
      return json({ error: 'channels must list "email", "push" or both' }, 400)
    }
    const channels = (requested as TapToPayChannel[] | undefined) ?? [...CHANNELS]

    if (send) {
      if (role !== 'super') return json({ error: 'Sending the launch requires the super staff role.' }, 403)
      // Validated before anything goes out: a send cannot be recalled.
      const reason = String(input['reason'] ?? '').trim().slice(0, 500)
      if (reason.length < 8) {
        return json({ error: 'A send needs a reason of at least 8 characters; it reaches every eligible merchant.' }, 400)
      }
      const report = await runTapToPayLaunch({ send: true, channels }, launchDeps(true))
      if (report.refused) {
        return json(
          {
            error:
              'Tap to Pay on iPhone is not released on this deployment (TAP_TO_PAY_IPHONE_RELEASED is not true). Nothing was sent.',
            report,
          },
          409,
        )
      }
      await addAdminAudit(firebaseAdmin.app().firestore(), {
        action: 'tap-to-pay-launch.send',
        actorUid: decoded.uid,
        actorEmail: decoded.email ? String(decoded.email) : null,
        target: 'tap-to-pay-iphone-launch',
        reason,
        before: null,
        after: {
          channels,
          emailSent: report.email.sent,
          emailDeferred: report.email.deferred,
          emailFailed: report.email.failed,
          pushSent: report.push.sent,
          pushFailed: report.push.failed,
          remaining: report.remaining,
          image: report.image,
        },
        at: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      })
      return json(report)
    }

    return json(await runTapToPayLaunch({ send: false, channels }, launchDeps(false)))
  } catch (error) {
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error('[tap-to-pay-launch] failed', error)
    return json({ error: 'The launch could not be read' }, 500)
  }
}

export { handler as tapToPayLaunchAdmin }
