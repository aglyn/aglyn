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

/**
 * Accounting in the native apps' navigation (AGL-3943): the rows this plugin
 * adds to the manifest the shells draw, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * Imports only the core's plain nav module, so the native contracts read it.
 */

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  {
    list: 'workspace',
    group: 'workspace',
    row: {
      id: 'accounting',
      label: 'Accounting',
      icon: nativeNavIcon('banknote', 'account_balance'),
      screen: 'accounting.books',
      pluginId: 'accounting',
      // The org tab strip's permission (plugin.ts); a plan sells
      // `features.commerce`, so the entitlement never hides the tab.
      permissions: ['accounting.manage'],
      order: 70,
      // The console's two sections (`ACCOUNTING_CONSOLE_SECTIONS`, AGL-4305): the connection is the books screen.
      sections: [
        nativeNavHubSection('org', '/accounting', 'connection', 'Connection', 'accounting.books'),
        nativeNavHubSection('org', '/accounting', 'activity', 'Sync activity', 'accounting.activity'),
      ],
      console: nativeNavRef('orgPluginTab', '/accounting'),
      // The console's help for this tab, now that the guide is listed (AGL-3614).
      docs: '/commerce-and-bookings/commerce/connect-quickbooks-online',
    },
  },
]
