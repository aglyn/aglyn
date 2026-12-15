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

import { holdsSiteKey, siteKeyRefusal } from '@aglyn/aglyn/app-utils/host-permissions'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  getOrgForHost,
  isImpersonationSession,
  lockdownRefusal,
} from '@aglyn/tenant-data-admin'
import { handlePluginStorage } from '@aglyn/tenant-data-admin/server/plugin-storage'
import { defaultPluginStorageDeps } from '@aglyn/tenant-data-admin/server/plugin-storage-deps'
import { invalidIdTokenResponse } from '../_lib/invalid-id-token-response'

export const dynamic = 'force-dynamic'

/**
 * A plugin's records on a site, as a member reaches them in the console
 * (AGL-4291): a signed-in, verified member who may edit the site, or staff.
 * What a member may do to each record is the handler's to decide.
 */
export async function POST(request: Request): Promise<Response> {
  const authorization = request.headers.get('authorization') ?? ''
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : ''
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const hostId = typeof body['hostId'] === 'string' ? body['hostId'] : ''
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(hostId)) return Response.json({ error: 'Unknown site' }, { status: 400 })
  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) return emailUnverifiedResponse()
    const host = await firebaseAdmin.app().firestore().collection('hosts').doc(hostId).get()
    if (!host.exists) return Response.json({ error: 'Unknown site' }, { status: 404 })
    if (decoded['staff'] !== true && !holdsSiteKey(host, decoded.uid, 'site.edit')) {
      return Response.json({ error: siteKeyRefusal('site.edit') }, { status: 403 })
    }
    // Lockdown verdict (AGL-1506): the site's and its workspace's; staff pass.
    const locked = await lockdownRefusal({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org: (await getOrgForHost(hostId))?.org,
      host: host.data(),
    })
    if (locked) return locked
    const outcome = await handlePluginStorage(defaultPluginStorageDeps(), body, { kind: 'member', uid: decoded.uid })
    return Response.json(outcome.body, { status: outcome.status, headers: outcome.headers })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993).
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error('[plugin-storage] member call failed', error)
    return Response.json({ error: 'This could not be saved. Try again.' }, { status: 500 })
  }
}
