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
 * Sequences in the native apps' navigation (AGL-3943): the rows this plugin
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
      id: 'sequences',
      label: 'Sequences',
      icon: nativeNavIcon('paperplane', 'send'),
      screen: 'outreach.sequences',
      pluginId: 'outreach',
      // The org tab strip's gates (plugin.ts): Use Sequences, and the
      // `features.outreach` entitlement no plan carries.
      permissions: ['outreach.use'],
      requiresFeature: 'outreach',
      order: 80,
      // The console's three sections (`OUTREACH_CONSOLE_SECTIONS`, AGL-4305).
      sections: [
        nativeNavHubSection('org', '/outreach', 'sequences', 'All sequences', 'outreach.sequences'),
        nativeNavHubSection('org', '/outreach', 'mailboxes', 'Mailboxes', 'outreach.mailboxes'),
        nativeNavHubSection('org', '/outreach', 'compliance', 'Compliance', 'outreach.compliance'),
      ],
      docs: '/content-and-data/crm/sequences',
      console: nativeNavRef('orgPluginTab', '/outreach'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'outreach', id: 'outreach.page', path: '/outreach', screen: 'outreach.sequences' },
  { plugin: 'outreach', id: 'outreach.sequences-page', path: '/outreach/sequences', screen: 'outreach.sequences' },
  { plugin: 'outreach', id: 'outreach.mailboxes-page', path: '/outreach/mailboxes', screen: 'outreach.mailboxes' },
  { plugin: 'outreach', id: 'outreach.compliance-page', path: '/outreach/compliance', screen: 'outreach.compliance' },
  { plugin: 'outreach', id: 'outreach.sequence-page', path: '/outreach/sequences/:sequence', screen: 'outreach.sequences' },
  // One person in a sequence (AGL-4305).
  {
    plugin: 'outreach',
    id: 'outreach.enrollment-page',
    path: '/outreach/sequences/:sequence/enrollments/:enrollment',
    screen: 'outreach.enrollment',
  },
]
