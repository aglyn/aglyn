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

import type { PluginSiteAccountReader } from '@aglyn/aglyn/plugin-manager/plugin-site-accounts'
import { readActiveMemberSession } from './membership'

/**
 * Which site account a visitor is signed in to (AGL-4346), so what another
 * plugin keeps for them follows the account. Read from the member's own
 * session the way every member endpoint reads it: a suspended or signed-out
 * member is nobody.
 */
export const commerceSiteAccountReader: PluginSiteAccountReader = {
  async readAccount({ hostId, cookies }) {
    const session = await readActiveMemberSession({ cookies } as never, hostId)
    return session.status === 'active' ? { accountId: session.memberId } : null
  },
}
