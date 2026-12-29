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

import { runPluginDeclarationsRepair } from './plugin-declarations-repair'
import { definePluginServiceContract, registerPluginService, resolvePluginServices } from './plugin-services'

/**
 * Which account a visitor is signed in to on a published site (AGL-4346).
 *
 * One plugin keeps a site's accounts and their sessions; the platform keeps
 * other plugins' records, and a signed-in visitor's belong to the account
 * rather than to the browser. Neither may import the other, so the plugin
 * registers a reader of its own session here, from its server declarations,
 * and the platform learns an opaque id and nothing else about the person.
 */
export interface PluginSiteAccountReader {
  /**
   * The account the request's session belongs to. Null when signed out, when
   * the session is not this site's, and when the account is suspended.
   */
  readAccount(request: {
    hostId: string
    cookies: Readonly<Record<string, string>>
  }): Promise<{ accountId: string } | null>
}

export const PLUGIN_SITE_ACCOUNTS = definePluginServiceContract<PluginSiteAccountReader>('core.site-accounts', {
  multiple: true,
})

export function registerPluginSiteAccountReader(
  reader: PluginSiteAccountReader,
  options?: { pluginId?: string },
): void {
  registerPluginService(PLUGIN_SITE_ACCOUNTS, reader, {
    ...(options?.pluginId ? { pluginId: options.pluginId } : {}),
  })
}

/**
 * Every registered reader with the plugin it belongs to, so a caller asks
 * only the plugins its site runs. Declarations are repaired once when nobody
 * is registered, as the other server seams do.
 */
export async function listPluginSiteAccountReaders(): Promise<
  Array<{ pluginId: string; reader: PluginSiteAccountReader }>
> {
  if (!resolvePluginServices(PLUGIN_SITE_ACCOUNTS).length) {
    try {
      await runPluginDeclarationsRepair()
    } catch (error) {
      console.error('[site-accounts] the declarations repair failed', error)
    }
  }
  return resolvePluginServices(PLUGIN_SITE_ACCOUNTS).map((entry) => ({ pluginId: entry.pluginId, reader: entry.impl }))
}
