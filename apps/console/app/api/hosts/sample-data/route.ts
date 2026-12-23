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
import { pluginRequestFromWeb } from '@aglyn/aglyn/server'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  getOrgForHost,
  isImpersonationSession,
  lockdownRefusal,
  logHostActivity,
} from '@aglyn/tenant-data-admin'
import { removeSiteSamples } from '@aglyn/tenant-data-admin/server/sample-data'
import { registerPluginServerDeclarations } from '../../../../constants/plugins.declarations.server.generated'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

/**
 * `POST /api/hosts/sample-data` `{ hostId }`: removes every sample record a
 * new site was seeded with (AGL-4285), through each plugin's own provider.
 *
 * Gated on "Manage site settings" (`site.manage`), a permission key, like
 * the site's other whole-site acts (import, export, delete). Only records
 * still marked as samples are touched: one the owner has edited and saved is
 * theirs. Answers what each plugin removed; `complete: false` when one
 * failed, which keeps the site's banner so the owner can try again.
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 })
  const hostId = String(body?.hostId ?? '')
  if (!hostId || hostId.includes('/')) return Response.json({ error: 'Missing hostId' }, { status: 400 })

  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) return emailUnverifiedResponse()
    const hostSnapshot = await firebaseAdmin.app().firestore().collection('hosts').doc(hostId).get()
    if (!hostSnapshot.exists) return Response.json({ error: 'Unknown site' }, { status: 404 })
    if (!holdsSiteKey(hostSnapshot, decoded.uid, 'site.manage')) {
      return Response.json({ error: siteKeyRefusal('site.manage') }, { status: 403 })
    }
    const orgId = String(hostSnapshot.get('orgId') ?? '')
    if (!orgId) return Response.json({ error: 'Unknown site' }, { status: 404 })

    // A locked site or workspace is not changed, by the same verdict its other
    // whole-site acts ask for; staff pass it.
    const owningOrg = await getOrgForHost(hostId)
    const locked = await lockdownRefusal({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org: owningOrg?.org,
      host: hostSnapshot.data(),
    })
    if (locked) return locked

    await registerPluginServerDeclarations().catch((error: unknown) => {
      console.error('[hosts/sample-data] plugin declarations failed', error)
    })
    const { removed, complete } = await removeSiteSamples({ orgId, hostId })
    const total = Object.values(removed).reduce<number>((sum, count) => sum + (count ?? 0), 0)
    await logHostActivity(
      hostId,
      { uid: decoded.uid, email: decoded.email ? String(decoded.email) : null },
      `Removed the sample data (${total} record${total === 1 ? '' : 's'})`,
      { type: 'host', id: hostId, name: String(hostSnapshot.get('displayName') ?? '') },
    )
    if (!complete) {
      return Response.json(
        { removed, complete, error: 'Some sample data could not be removed. Try again in a minute.' },
        { status: 502 },
      )
    }
    return Response.json({ removed, complete }, { status: 200 })
  } catch (error) {
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error('[hosts/sample-data]', error)
    return Response.json({ error: 'The sample data could not be removed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
