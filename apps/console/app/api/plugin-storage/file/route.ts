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

// lockdown-423: exempt — a read of one file by its record's id and its own,
// both random, with no workspace session behind it; the shared handler
// refuses it with a 423 while the SITE is locked (`pluginFilesLocked` in
// libs/tenant/data/admin/src/lib/server/plugin-storage-deps.ts, which reads
// getSiteLockdown), on the terms the site's media stops.

import { pluginStorageFileResponse } from '@aglyn/tenant-data-admin/server/plugin-storage'
import { defaultPluginStorageDeps } from '@aglyn/tenant-data-admin/server/plugin-storage-deps'

export const dynamic = 'force-dynamic'

/** A plugin record's file (AGL-4291): by the record's id and the file's, both random. */
export async function GET(request: Request): Promise<Response> {
  try {
    return await pluginStorageFileResponse(defaultPluginStorageDeps(), new URL(request.url))
  } catch (error) {
    console.error('[plugin-storage] file read failed', error)
    return new Response('Not available', { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
