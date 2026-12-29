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

import { resolveHostEnabledPlugins } from '@aglyn/aglyn/plugin-manager/enabled-plugins'
import { listPluginSiteAccountReaders } from '@aglyn/aglyn/plugin-manager/plugin-site-accounts'
import { readRequestCookies } from '@aglyn/aglyn/app-utils/request-cookies'
import { firebaseAdmin } from './firebase-admin'
import { getHostDocAdmin, getOrgForHost } from './organizations'
import { defaultPluginStorageIds, type PluginStorageDeps } from './plugin-storage'
import { getRealmPluginInstalls } from './realm-plugins'
import { lockdownStopsMediaDelivery } from './serve-media-cdn'
import { getSiteLockdown } from './tenant-write-lockdown'
import {
  defaultVisitorUploadDeps,
  deleteVisitorUpload,
  deleteVisitorUploads,
  finalizeVisitorUpload,
  mintVisitorUploadTicket,
} from './visitor-upload'

/**
 * Whether a site runs a plugin now (AGL-4291): a marketplace plugin pinned,
 * trusted and switched on for it (by its manifest id, its identity or its
 * listing), or a built-in plugin the workspace and the site have on.
 */
export async function sitePluginAllowed(hostId: string, pluginId: string): Promise<boolean> {
  if (devBundlePluginIds().includes(pluginId)) return true
  const installs = await getRealmPluginInstalls({ hostId })
  if (installs.some((install) => install.pluginId === pluginId || install.identity === pluginId || install.listingId === pluginId)) {
    return true
  }
  const [owner, host] = await Promise.all([getOrgForHost(hostId), getHostDocAdmin(hostId)])
  if (!owner) return false
  return resolveHostEnabledPlugins(
    owner.org as { enabledPlugins?: string[] },
    host as { disabledPlugins?: string[]; enabledPlugins?: string[] } | null,
  ).includes(pluginId)
}

/**
 * The plugins the DEV-ONLY realm loop loads from a local bundle (AGL-4291):
 * they have no install, so without this a plugin author could not see their
 * records work before publishing. Empty in a production build and without the
 * loop's explicit opt-in (`NEXT_PUBLIC_PLUGIN_DEV=enabled`, AGL-516), the same
 * terms the dev manifests are read on.
 */
export function devBundlePluginIds(env: Record<string, string | undefined> = process.env): string[] {
  if (env['NODE_ENV'] === 'production' || env['NEXT_PUBLIC_PLUGIN_DEV'] !== 'enabled') return []
  return (env['NEXT_PUBLIC_PLUGIN_DEV_BUNDLES'] ?? '')
    .split(',')
    .map((entry) => entry.split('=')[0]?.trim() ?? '')
    .filter(Boolean)
}

/**
 * The site account a visitor is signed in to (AGL-4346), as the plugin that
 * keeps the site's accounts reads its own session; null for nobody. Asked
 * only when the request carries a cookie, and answered only by a plugin the
 * site runs.
 */
export async function siteAccountOf(request: Request, hostId: string): Promise<string | null> {
  const cookies = readRequestCookies(request)
  if (!hostId || !Object.keys(cookies).length) return null
  for (const { pluginId, reader } of await listPluginSiteAccountReaders()) {
    const account = await reader.readAccount({ hostId, cookies })
    if (account?.accountId && (await sitePluginAllowed(hostId, pluginId))) return account.accountId
  }
  return null
}

/**
 * Whether a site's lock stops its plugin files being served (AGL-4291): on
 * the same terms its media stops (`lockdownStopsMediaDelivery`), so a
 * security or manual lock takes a shopper's uploaded logo down with the rest.
 */
export async function pluginFilesLocked(hostId: string): Promise<boolean> {
  const nowMs = Date.now()
  return lockdownStopsMediaDelivery(await getSiteLockdown(hostId, nowMs), nowMs)
}

export function defaultPluginStorageDeps(): PluginStorageDeps {
  return {
    firestore: () => firebaseAdmin.app().firestore(),
    uploads: async () => {
      const deps = defaultVisitorUploadDeps()
      return {
        mint: (input) => mintVisitorUploadTicket(deps, input),
        finalize: (input) => finalizeVisitorUpload(deps, input),
        remove: (path) => deleteVisitorUpload(deps, path),
        removeAll: (scope) => deleteVisitorUploads(deps, scope),
        stream: (path) => deps.bucket().file(path).createReadStream(),
      }
    },
    pluginAllowed: sitePluginAllowed,
    siteLocked: pluginFilesLocked,
    now: () => Date.now(),
    ...defaultPluginStorageIds,
  }
}
