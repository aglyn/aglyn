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

import {
  nativeNavHubSection,
  nativeNavIcon,
  nativeNavRef,
  type NativeNavContribution,
} from '@aglyn/aglyn/app-utils/native-nav'
import type { NativeLinkRoute } from '@aglyn/aglyn/app-utils/native-links'

/**
 * Phone in the native apps' navigation (AGL-4305): the workspace's Phone
 * tab, with the console's four sections, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * The console's three gates hold here too: the shells drop a plugin whose
 * release flag (`release_phone`) is off, the row asks `phone.use`, and the
 * screens show the add-on notice the status route answers for a workspace
 * without the `phone` feature, as the console's page does.
 *
 * Imports only the core's plain nav module, so the native contracts read it.
 */

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  {
    list: 'workspace',
    group: 'workspace',
    row: {
      id: 'phone',
      label: 'Phone',
      icon: nativeNavIcon('phone', 'call'),
      screen: 'business-phone.inbox',
      pluginId: 'business-phone',
      // The org tab strip's gate (plugin.ts): Use Phone.
      permissions: ['phone.use'],
      order: 82,
      // The console's four sections (plugin.ts `orgNavItems[0].sections`).
      sections: [
        nativeNavHubSection('org', '/business-phone', 'inbox', 'Inbox', 'business-phone.inbox'),
        nativeNavHubSection('org', '/business-phone', 'calls', 'Calls', 'business-phone.calls'),
        nativeNavHubSection('org', '/business-phone', 'setup', 'Setup', 'business-phone.setup'),
        nativeNavHubSection('org', '/business-phone', 'settings', 'Settings', 'business-phone.settings'),
      ],
      keywords: ['texts', 'calls', 'voicemail', 'business number'],
      docs: '/content-and-data/crm/phone',
      console: nativeNavRef('orgPluginTab', '/business-phone'),
    },
  },
]

/**
 * The console paths Phone's screens answer in the apps (AGL-4305): both apps register exactly these from the generated
 * table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to it. Each
 * id is one `mobile.contributes.deepLinks` names in plugins.config.json. The hub opens on its first section, the Inbox,
 * as the console's does.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'business-phone', id: 'business-phone.page', path: '/business-phone', screen: 'business-phone.inbox' },
  { plugin: 'business-phone', id: 'business-phone.inbox-page', path: '/business-phone/inbox', screen: 'business-phone.inbox' },
  { plugin: 'business-phone', id: 'business-phone.calls-page', path: '/business-phone/calls', screen: 'business-phone.calls' },
  { plugin: 'business-phone', id: 'business-phone.setup-page', path: '/business-phone/setup', screen: 'business-phone.setup' },
  {
    plugin: 'business-phone',
    id: 'business-phone.settings-page',
    path: '/business-phone/settings',
    screen: 'business-phone.settings',
  },
]
