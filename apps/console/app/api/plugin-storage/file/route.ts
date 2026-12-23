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

import { holdsSiteKey } from '@aglyn/aglyn/app-utils/host-permissions'
import { firebaseAdmin, getOrgForHost, lockdownRefusal } from '@aglyn/tenant-data-admin'
import { pluginStorageFileResponse } from '@aglyn/tenant-data-admin/server/plugin-storage'
import { defaultPluginStorageDeps } from '@aglyn/tenant-data-admin/server/plugin-storage-deps'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

export const dynamic = 'force-dynamic'

/**
 * A plugin record's file (AGL-4291): by the record's id and the file's, both
 * random. A member who may edit the site, signed in with a bearer token as the
 * console's plugin storage sends one, reads staff drafts too; without one, or
 * with one that does not hold the key, the read is a visitor's.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const hostId = url.searchParams.get('hostId') ?? ''
  const authorization = request.headers.get('authorization') ?? ''
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : ''
  try {
    let drafts = false
    if (idToken && /^[A-Za-z0-9_-]{1,128}$/.test(hostId)) {
      const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
      const host = await firebaseAdmin.app().firestore().collection('hosts').doc(hostId).get()
      const staff = decoded['staff'] === true
      if (host.exists && (staff || holdsSiteKey(host, decoded.uid, 'site.edit'))) {
        // Lockdown verdict (AGL-1506): the site's and its workspace's; staff pass.
        const locked = await lockdownRefusal({
          request,
          staff,
          uid: decoded.uid,
          org: (await getOrgForHost(hostId))?.org,
          host: host.data(),
        })
        if (locked) return locked
        drafts = true
      }
    }
    return await pluginStorageFileResponse(defaultPluginStorageDeps(), url, { drafts })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993).
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error('[plugin-storage] file read failed', error)
    return new Response('Not available', { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
