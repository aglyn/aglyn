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

import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import { lockPluginRecord, readPluginRecordLine } from '@aglyn/tenant-data-admin/server/plugin-storage'
import { sitePluginAllowed } from '@aglyn/tenant-data-admin/server/plugin-storage-deps'

/*==========================================
 * The platform's plugin storage, as the store reads a line from it
 * (AGL-4291). Loaded lazily by , only for a line that
 * names a record no resolver of its own answers for.
 *=========================================*/

const deps = { firestore: () => firebaseAdmin.app().firestore(), now: () => Date.now() }

export function readStoredRecordLine(input: { hostId: string; pluginId: string; recordId: string }) {
  return readPluginRecordLine(deps, input)
}

export function lockStoredRecord(input: { hostId: string; pluginId: string; recordId: string; checkoutId: string }) {
  return lockPluginRecord(deps, input)
}

export { sitePluginAllowed }
