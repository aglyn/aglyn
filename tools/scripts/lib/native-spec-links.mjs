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
 * The spec screens' own links, as rows of the native link table
 * (`NATIVE_DEEP_LINKS`, AGL-4305): every `links` entry of every
 * `*.screens.json` the apps load, the core's (`libs/native/screens`, plugin
 * `core`) and each plugin's (its Apple resources, which the Android copy links
 * to). Ids are the ones the kits register: `<screen id>.link`, `.link2`, ….
 *
 * A spec screen's `scope` says where its links are preferred when another
 * link shares the path: a site's Admin and the staff console's both answer
 * `/admin` (AGL-4305).
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const LINK_SCOPES = { site: 'site', staff: 'staff' }

/** The `*.screens.json` files of one folder, by name, as both kits load them. */
function specFiles(root, folder) {
  let names
  try {
    names = readdirSync(join(root, folder))
  } catch {
    return []
  }
  return names
    .filter((name) => name.endsWith('.screens.json'))
    .sort()
    .map((name) => join(folder, name))
}

/** Every plugin's spec folder: `libs/plugins/<id>/src/ios/Sources/<target>/Resources`, by plugin id. */
function pluginSpecFolders(root) {
  const folders = []
  for (const plugin of readdirSync(join(root, 'libs/plugins')).sort()) {
    const sources = join('libs/plugins', plugin, 'src/ios/Sources')
    let targets
    try {
      targets = readdirSync(join(root, sources))
    } catch {
      continue
    }
    for (const target of targets.sort()) folders.push({ plugin, folder: join(sources, target, 'Resources') })
  }
  return folders
}

/** The rows for one spec file's screens. */
function linksOf(root, file, plugin) {
  const { screens = [] } = JSON.parse(readFileSync(join(root, file), 'utf8'))
  return screens.flatMap((screen) =>
    (screen.links ?? []).map((path, index) => ({
      plugin,
      id: index === 0 ? `${screen.id}.link` : `${screen.id}.link${index + 1}`,
      path,
      screen: screen.id,
      ...(LINK_SCOPES[screen.scope] ? { scope: LINK_SCOPES[screen.scope] } : {}),
      spec: true,
    })),
  )
}

/** Every spec screen's links: the core's, then each plugin's, by plugin and file name. */
export function specLinks(root) {
  const core = specFiles(root, 'libs/native/screens').flatMap((file) => linksOf(root, file, 'core'))
  const plugins = pluginSpecFolders(root).flatMap(({ plugin, folder }) =>
    specFiles(root, folder).flatMap((file) => linksOf(root, file, plugin)),
  )
  return [...core, ...plugins]
}
