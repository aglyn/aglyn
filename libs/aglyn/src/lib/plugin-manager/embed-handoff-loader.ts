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

/*==========================================
 * LOADING THE PLUGINS THAT ANSWER AN EMBED HAND-OFF.
 *
 * A published page loads a plugin's site code only where it places one of
 * that plugin's elements (`required-site-plugins.ts`). A page whose only
 * element is the embed has none of commerce's or forms' code, so the actions
 * they register are not there. The page that renders the site hands this
 * module a loader, and the block asks it for the plugins whose records it
 * allows, when a hand-off arrives: the code loads for the shopper who used
 * the embed, and for nobody else. The loader only ever loads plugins the
 * site has switched on.
 *
 * Its own module, importing nothing, because every published page sets it:
 * the hand-off's message gate and registry load only with an embed that
 * has the hand-off switched on.
 *=========================================*/

type EmbedHandoffPluginLoader = (pluginIds: readonly string[]) => Promise<void>

let pluginLoader: EmbedHandoffPluginLoader | null = null

/** Set by the surface that renders a published page. */
export function setEmbedHandoffPluginLoader(loader: EmbedHandoffPluginLoader | null): void {
  pluginLoader = loader
}

/** Loads the plugins named, where a loader is set; resolves either way. */
export async function ensureEmbedHandoffPlugins(pluginIds: readonly string[]): Promise<void> {
  if (!pluginLoader || pluginIds.length === 0) return
  await pluginLoader(pluginIds).catch((): void => undefined)
}
