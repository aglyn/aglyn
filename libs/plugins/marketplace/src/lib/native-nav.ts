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
import { MARKETPLACE_LICENSES_SECTION_ID } from './model/marketplace-section-ids'
import type { NativeLinkRoute } from '@aglyn/aglyn/app-utils/native-links'

/**
 * The Marketplace in the native apps' navigation (AGL-3943): the rows this plugin
 * adds to the manifest the shells draw, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * Imports only the core's plain nav module and the hub's section id, so the
 * native contracts read it.
 */

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  {
    list: 'workspace',
    group: 'workspace',
    row: {
      id: 'marketplace',
      label: 'Marketplace',
      icon: nativeNavIcon('storefront', 'storefront'),
      screen: 'marketplace.browse',
      pluginId: 'marketplace',
      order: 110,
      sections: [
        nativeNavHubSection('org', '/marketplace', 'browse', 'Browse All', 'marketplace.browse'),
        nativeNavHubSection('org', '/marketplace', 'installed', 'Installed', 'marketplace.installed'),
        nativeNavHubSection('org', '/marketplace', MARKETPLACE_LICENSES_SECTION_ID, 'Licenses', 'marketplace.licenses'),
        // The seller half: publishing opens the publish hub and its eight forms; the four seller cards are the
        // tabs of one Selling screen, opened on the card the console's section names.
        nativeNavHubSection('org', '/marketplace', 'upload', 'Upload / Publish', 'marketplace.publish'),
        ...(
          [
            ['profile', 'Publisher Profile'],
            ['listings', 'Listings'],
            ['payouts', 'Payouts'],
            ['sales', 'Sales'],
          ] as const
        ).map(([id, label]) =>
          nativeNavHubSection('org', '/marketplace', id, label, 'marketplace.sell', { params: { section: id } }),
        ),
      ],
      docs: '/developers/plugins/overview',
      console: nativeNavRef('orgPluginTab', '/marketplace'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'marketplace', id: 'marketplace.page', path: '/marketplace', screen: 'marketplace.browse' },
  { plugin: 'marketplace', id: 'marketplace.browse-page', path: '/marketplace/browse', screen: 'marketplace.browse' },
  { plugin: 'marketplace', id: 'marketplace.installed-page', path: '/marketplace/installed', screen: 'marketplace.installed' },
  { plugin: 'marketplace', id: 'marketplace.licences-page', path: '/marketplace/licences', screen: 'marketplace.licenses' },
  { plugin: 'marketplace', id: 'marketplace.sell-page', path: '/marketplace/:section(profile|listings|payouts|sales)', screen: 'marketplace.sell' },
  // `publish` and `publisher` are the hub's own pages (`/publish/plugin`, `/publisher/{handle}`), never a listing.
  { plugin: 'marketplace', id: 'marketplace.listing-page', path: '/marketplace/:listingId(!upload|publish|publisher)', screen: 'marketplace.listing' },
  // A publisher's page: their profile and what they have shared (AGL-4305).
  { plugin: 'marketplace', id: 'marketplace.publisher-page', path: '/marketplace/publisher/:publisher', screen: 'marketplace.publisher' },
  // The Design Studio's templates, a marketplace plugin's page on a site (AGL-4305): the screen asks the site's installs.
  { plugin: 'marketplace', id: 'marketplace.design-studio-page', path: '/design-studio', screen: 'marketplace.design-studio', scope: 'site' },
]
