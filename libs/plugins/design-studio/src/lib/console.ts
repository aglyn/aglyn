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

import { registerConsoleExtension } from '@aglyn/aglyn'
import { BUNDLE_ID } from './constants/bundle-common'
import { mdiPaletteOutline } from './constants/icons'
import { DesignOrderLine } from './components/console/order-line'
import DesignStudioTemplatesPage from './components/console/templates-page'

/**
 * The Design Studio's console half (AGL-4288): one site-level page, Design
 * Studio, where a store keeps the templates its shoppers design on, behind
 * `site.edit`; and under each order line that carries a design, Open design
 * and Download print pack.
 *
 * Registered under the plugin's identity: the console lists a marketplace
 * install under every id it answers to (AGL-4291).
 */
export function registerDesignStudioConsole(): void {
  registerConsoleExtension({
    pluginId: BUNDLE_ID,
    displayName: 'Design Studio',
    navItems: [
      {
        label: 'Design Studio',
        href: '/design-studio',
        icon: { path: mdiPaletteOutline.path },
        permission: 'site.edit',
        Component: DesignStudioTemplatesPage,
      },
    ],
    // Under each order line that carries a design: open it, download the
    // print pack. Whoever can open the order can make it.
    widgets: [{ slot: 'orderLine', widgetId: 'design-studio-order-line', title: 'Design', Component: DesignOrderLine }],
  })
}
