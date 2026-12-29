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

import { readClientIp, NO_CLIENT_ADDRESS_BUCKET } from '@aglyn/aglyn/app-utils/request-ip'
import { crossOriginPluginWriteRefusal } from '@aglyn/aglyn/server'
import { visitorWriteRateLimitRefusal, visitorWriteRefusal } from '@aglyn/tenant-data-admin'
import { handlePluginStorage } from '@aglyn/tenant-data-admin/server/plugin-storage'
import { defaultPluginStorageDeps, siteAccountOf } from '@aglyn/tenant-data-admin/server/plugin-storage-deps'

export const dynamic = 'force-dynamic'

/**
 * A plugin's records on a site, as a visitor reaches them (AGL-4291). The
 * gates every visitor write meets on the plugin dispatcher, in its order:
 * the same-origin check, the site's lockdown, the visitor-write limit; then
 * the handler, which decides what this visitor may read and change, by the
 * site account they are signed in to (AGL-4346) or the keys they present.
 */
export async function POST(request: Request): Promise<Response> {
  const foreignOrigin = crossOriginPluginWriteRefusal({ path: 'plugin-storage', request })
  if (foreignOrigin) return foreignOrigin
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const hostId = typeof body['hostId'] === 'string' ? body['hostId'] : ''
  // Reading published records or your own is a read, and a paused site still
  // answers it; making or changing one is a write.
  const reading = ['list', 'mine', 'get'].includes(String(body['action'] ?? ''))
  if (hostId && !reading) {
    const paused = await visitorWriteRefusal({ hostId, intent: 'write', surface: 'generic' })
    if (paused) return paused
  }
  const limited = await visitorWriteRateLimitRefusal({ path: 'plugin-storage', hostId, request })
  if (limited) return limited
  try {
    const outcome = await handlePluginStorage(defaultPluginStorageDeps(), body, {
      kind: 'visitor',
      ip: readClientIp(request.headers) ?? NO_CLIENT_ADDRESS_BUCKET,
      // Published records are everyone's, so that read asks nothing about the visitor.
      accountId: body['action'] === 'list' ? null : await siteAccountOf(request, hostId),
    })
    return Response.json(outcome.body, { status: outcome.status, headers: outcome.headers })
  } catch (error) {
    console.error('[plugin-storage] visitor call failed', error)
    return Response.json({ error: 'This could not be saved. Try again.' }, { status: 500 })
  }
}
