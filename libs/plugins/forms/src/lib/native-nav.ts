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
  type NativeNavContribution,
  type NativeNavCreateContribution,
  nativeNavIcon,
  nativeNavRef,
} from '@aglyn/aglyn/app-utils/native-nav'
import type { NativeLinkRoute } from '@aglyn/aglyn/app-utils/native-links'

/**
 * The Forms area in the native apps' navigation (AGL-3943): the rows this plugin
 * adds to the manifest the shells draw, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * Imports only the core's plain nav module, so the native contracts read it.
 */

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  {
    list: 'site',
    group: 'website',
    row: {
      id: 'forms',
      label: 'Forms',
      icon: nativeNavIcon('list.bullet.rectangle', 'dynamic_form'),
      screen: 'forms.list',
      pluginId: 'forms',
      order: 30,
      docs: '/content-and-data/forms/overview',
      console: nativeNavRef('hostPluginTab', '/forms'),
    },
  },
]

/** A form, the console's "Create Form" on Forms. */
export const NATIVE_NAV_CREATE: readonly NativeNavCreateContribution[] = [
  {
    scope: 'site',
    item: {
      id: 'form',
      label: 'Form',
      icon: nativeNavIcon('list.bullet.rectangle', 'dynamic_form'),
      screen: 'forms.list',
      params: { new: '1' },
      pluginId: 'forms',
      order: 60,
      console: nativeNavRef('hostPluginTab', '/forms'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'forms', id: 'forms.page', path: '/forms', screen: 'forms.list' },
  { plugin: 'forms', id: 'forms.record', path: '/forms/:formId', screen: 'forms.form' },
]
