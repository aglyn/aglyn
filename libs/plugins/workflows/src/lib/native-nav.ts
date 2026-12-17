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
 * Automation in the native apps' navigation (AGL-3943): the rows this plugin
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
      id: 'automation',
      label: 'Automation',
      icon: nativeNavIcon('bolt', 'bolt'),
      // The automation hub on the organization's sections (Org automations, and every site's workflows, actions and
      // webhooks), as the console's workspace Automation tab lists them; never the new-automation editor.
      screen: 'workflows.automation',
      params: { scope: 'org' },
      pluginId: 'workflows',
      order: 60,
      // The console's four sections (`WORKFLOWS_ORG_CONSOLE_SECTIONS`), each the hub on that section (AGL-4305).
      sections: [
        ['automations', 'Org automations'],
        ['workflows', 'Workflows'],
        ['actions', 'Actions'],
        ['webhooks', 'Webhooks'],
      ].map(([id, label]) =>
        nativeNavHubSection('org', '/automation', id, label, 'workflows.automation', {
          params: { scope: 'org', section: id },
        }),
      ),
      docs: '/marketing-and-automation/workflows-and-actions/overview',
      console: nativeNavRef('orgPluginTab', '/automation'),
    },
  },
  {
    list: 'site',
    group: 'more',
    row: {
      id: 'automation',
      label: 'Automation',
      icon: nativeNavIcon('bolt', 'bolt'),
      screen: 'workflows.automation',
      pluginId: 'workflows',
      order: 10,
      // The console's three sections (`WORKFLOWS_CONSOLE_SECTIONS`), each the hub on that section (AGL-4305).
      sections: [
        ['workflows', 'Workflows'],
        ['actions', 'Actions'],
        ['webhooks', 'Webhooks'],
      ].map(([id, label]) =>
        nativeNavHubSection('host', '/automation', id, label, 'workflows.automation', { params: { section: id } }),
      ),
      docs: '/marketing-and-automation/workflows-and-actions/overview',
      console: nativeNavRef('hostPluginTab', '/automation'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'workflows', id: 'workflows.page', path: '/automation', screen: 'workflows.automation' },
  // A section of the hub, at either level: a site's workflows, actions and webhooks, and the workspace's four (the
  // hub reads `section` by the console's ids, and in a workspace answers with the organization's sections). The
  // `workflow`, `action` and `webhook` record routes land here too.
  {
    plugin: 'workflows',
    id: 'workflows.section-page',
    path: '/automation/:section(automations|workflows|actions|webhooks)',
    screen: 'workflows.automation',
  },
]
