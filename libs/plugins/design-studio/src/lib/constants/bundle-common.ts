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

/**
 * The manifest id (AGL-4288). Published from the Aglyn org, the plugin's
 * identity is `aglyn.design-studio`: the namespace of its elements and the
 * id its records are kept under in the platform's plugin storage.
 */
export const MANIFEST_ID = 'design-studio'

/** The bundle id, persisted as `pluginId` on every node this bundle places. */
export const BUNDLE_ID = 'aglyn.design-studio'

/** The plugin's id in the platform's plugin storage, and on a cart line. */
export const STORAGE_PLUGIN_ID = BUNDLE_ID

/** Plugin storage collections. */
export const TEMPLATES_COLLECTION = 'templates'
export const DESIGNS_COLLECTION = 'designs'
/** The one unfinished design kept for each product (AGL-4346). */
export const DRAFTS_COLLECTION = 'drafts'
/** The designs a shopper took off their list that a cart or an order still holds (AGL-4352). */
export const HIDDEN_COLLECTION = 'hidden'

/** An element id in the plugin's namespace. */
export const elementId = (role: string) => `${BUNDLE_ID}.${role}`
