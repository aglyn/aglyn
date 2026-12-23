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

import { pluginRequestFromWeb } from '@aglyn/aglyn/server'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  isImpersonationSession,
  lockdownRefusal,
  logOrgActivity,
  readOrgBilling,
} from '@aglyn/tenant-data-admin'
import { mirroredCommitmentTermEndMs } from '@aglyn/aglyn/app-utils/billing-term'
import { RETENTION_COLLECTION, RETENTION_KINDS } from '../../_lib/retention'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

/**
 * Self-serve organization deletion (AGL-485). This route only sets/clears
 * `orgs/{orgId}.erasureRequestedAt` — the same flag staff set in the admin
 * console. Nothing is deleted here: after a 7-day hold the erasure runs from
 * the `/api/admin/run-erasures` cron via `eraseOrg`, which hard-deletes the
 * org, its sites, files, Storage, credentials and Stripe customer and keeps
 * no copy of any of it (AGL-1443) — the record is an `adminAudit` row of ids
 * and counts. The request is reversible until the hold elapses, so an owner
 * can cancel.
 *
 * Owner-only — deleting an organization is more consequential than admin
 * management, so only the org's `ownerUid` may request or cancel it.
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const orgId = String(body?.orgId ?? '')
  const action = String(body?.action ?? '')
  if (!orgId || (action !== 'request' && action !== 'cancel')) {
    return Response.json({ error: 'Missing orgId or action' }, { status: 400 })
  }

  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const firestore = firebaseAdmin.app().firestore()
    const orgRef = firestore.collection('orgs').doc(orgId)
    const orgSnapshot = await orgRef.get()
    if (!orgSnapshot.exists) {
      return Response.json({ error: 'Unknown organization' }, { status: 404 })
    }
    // Owner-only (deleting an org is beyond admin management). Staff can
    // still use the admin console; this self-serve path is the owner's.
    if (orgSnapshot.get('ownerUid') !== decoded.uid) {
      return Response.json({
        error: 'Only the organization owner can delete it',
      }, { status: 403 })
    }

    // Lockdown verdict (AGL-1506): platform/org/user scopes with the org
    // doc already in hand; distinct 423 body; staff bypass is the
    // un-panic invariant.
    const locked = await lockdownRefusal({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org: orgSnapshot.data(),
    })
    if (locked) return locked

    const requesting = action === 'request'
    // A workspace inside a 12-month commitment is not deleted by its owner
    // (AGL-4286): the erasure removes the Stripe customer, which would end
    // the remaining installments. Cancelling the plan is still theirs to do,
    // and the delete opens in the term's last month. Staff use the admin
    // console; withdrawing a request is never refused.
    if (requesting && decoded['staff'] !== true) {
      const termEndMs = mirroredCommitmentTermEndMs(
        (await readOrgBilling(orgId)).subscription,
        Date.now(),
      )
      if (termEndMs !== null) {
        const endsOn = new Date(termEndMs).toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          timeZone: 'UTC',
        })
        return Response.json(
          {
            error:
              `This organization is on a yearly plan paid monthly until ${endsOn}, ` +
              'so it cannot be deleted yet. Cancel the plan in Billing and it ' +
              'ends on that date, or contact support.',
            code: 'commitment_in_term',
            commitmentEndsAt: new Date(termEndMs).toISOString(),
          },
          { status: 409 },
        )
      }
    }
    await orgRef.set(
      {
        erasureRequestedAt: requesting
          ? firebaseAdmin.firestore.FieldValue.serverTimestamp()
          : firebaseAdmin.firestore.FieldValue.delete(),
        updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    void logOrgActivity(
      orgId,
      { uid: decoded.uid, email: decoded.email },
      requesting
        ? 'Requested organization deletion'
        : 'Canceled organization deletion',
      { type: 'org', id: orgId },
    )
    if (requesting) {
      // Funnel accounting (AGL-1863): account deletion shares the retention
      // funnel with subscription cancel. A request that arrived without
      // completing the funnel still works — this endpoint predates the
      // funnel and staff/tooling call it — but it is recorded as
      // funnel-skipped so the churn numbers cannot silently exclude it.
      // Best-effort: the marker must never break a deletion request.
      const funnelId =
        typeof body?.funnelId === 'string' && body.funnelId
          ? String(body.funnelId)
          : null
      try {
        await orgRef
          .collection(RETENTION_COLLECTION)
          .doc()
          .create({
            kind: RETENTION_KINDS.deleteRequested,
            surface: 'account_delete',
            funnelSkipped: !funnelId,
            ...(funnelId ? { funnelId } : {}),
            plan: (orgSnapshot.get('plan') as string | undefined) ?? null,
            uid: decoded.uid,
            createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          })
      } catch {
        // Marker write failed — the deletion request itself succeeded.
      }
    }
    return Response.json({ ok: true, erasureRequested: requesting }, { status: 200 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Deletion request failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
