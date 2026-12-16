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
'use client'

import {
  createPluginStorage,
  pluginRecordFileUrl,
  PLUGIN_STORAGE_CONTRACT,
  PLUGIN_STORAGE_OWNER,
  type PluginStorageTransport,
} from '@aglyn/aglyn/app-utils/plugin-records'
import { registerPluginService } from '@aglyn/aglyn/plugin-manager/plugin-services'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { useUser } from '@aglyn/tenant-feature-instance'
import { useEffect, useRef } from 'react'

/**
 * Plugin storage in the console (AGL-4291): every call a plugin makes for its
 * records goes to the console's route, signed as the member, so a template a
 * plugin's console page saves is the site's, and its Besigner elements read
 * the site's records as the member editing them. Draws nothing.
 */
export default function ConsolePluginStorage() {
  // The signed-in user itself: `useUser()` answers `{ data }`, and handing
  // that wrapper to `authorizedFetch` read as signed out every time.
  const { data: user } = useUser()
  // Read at call time, so the registration made once follows a sign-in.
  const userRef = useRef(user)
  userRef.current = user
  useEffect(() => {
    const transport: PluginStorageTransport = {
      surface: 'console',
      fileUrl: pluginRecordFileUrl,
      readFile: (hostId, recordId, fileId) =>
        authorizedFetch(userRef.current as never, pluginRecordFileUrl(hostId, recordId, fileId)),
      async post(body) {
        const response = await authorizedFetch(userRef.current, '/api/plugin-storage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const parsed = (await response.json().catch(() => ({}))) as Record<string, unknown>
        return { status: response.status, body: parsed && typeof parsed === 'object' ? parsed : {} }
      },
    }
    // Registered again on a remount, which replaces the one before.
    registerPluginService(
      PLUGIN_STORAGE_CONTRACT,
      { forPlugin: (hostId, pluginId) => createPluginStorage(hostId, pluginId, transport) },
      { pluginId: PLUGIN_STORAGE_OWNER },
    )
  }, [])
  return null
}
