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
 * The Events area in the native apps' navigation (AGL-3943): the rows this plugin
 * adds to the manifest the shells draw, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * Imports only the core's plain nav module, so the native contracts read it.
 */

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  {
    list: 'site',
    group: 'sell',
    row: {
      id: 'events',
      label: 'Events',
      icon: nativeNavIcon('calendar', 'event'),
      screen: 'events-calendar.events',
      pluginId: 'events-calendar',
      order: 40,
      docs: '/content-and-data/events/overview',
      console: nativeNavRef('hostPluginTab', '/events'),
    },
  },
]

/** An event, the console's "Add event" on Events. */
export const NATIVE_NAV_CREATE: readonly NativeNavCreateContribution[] = [
  {
    scope: 'site',
    item: {
      id: 'event',
      label: 'Event',
      icon: nativeNavIcon('calendar', 'event'),
      screen: 'events-calendar.events',
      params: { new: '1' },
      pluginId: 'events-calendar',
      planFeature: 'eventCalendar',
      order: 50,
      console: nativeNavRef('hostPluginTab', '/events'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'events-calendar', id: 'events-calendar.page', path: '/events', screen: 'events-calendar.events' },
]
