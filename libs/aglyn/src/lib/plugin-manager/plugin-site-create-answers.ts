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
  definePluginServiceContract,
  registerPluginService,
  resolvePluginServices,
} from './plugin-services'

/**
 * Questions a plugin asks when a site is created (AGL-4061), answered in
 * "Create site" through the `hostCreateQuestions` zone and applied by the
 * create route once the site exists.
 *
 * The zone's widget collects its plugin's answer and hands it to the shell
 * under the plugin's own id; the shell sends every answer with the create;
 * the route hands each answer to the plugin that registered for it, and only
 * when that plugin runs on the new site. Core never reads an answer: what one
 * means, and what it writes, is the plugin's.
 *
 * An answer is optional by contract. A site created with none (an AI start, an
 * import, the API, or a person who left the question) is created exactly as
 * before, and the plugin asks again on its own pages.
 */

/** The site an answer is applied to, and who created it. */
export interface SiteCreateAnswerSite {
  orgId: string
  hostId: string
  uid: string
}

export interface PluginSiteCreateAnswerHandler {
  /**
   * Applies this plugin's answer to the site just created. The answer is the
   * request's, untrusted: anything not recognised is ignored. Never refuses the
   * create: the site already exists, so a failure is logged by the route and
   * the plugin's own pages ask again.
   */
  apply(answer: unknown, site: SiteCreateAnswerSite): Promise<void>
}

export const PLUGIN_SITE_CREATE_ANSWERS = definePluginServiceContract<PluginSiteCreateAnswerHandler>(
  'core.site-create-answers',
  { multiple: true },
)

/** Registers a plugin's handler for the answer its `hostCreateQuestions` widget collects. */
export function registerPluginSiteCreateAnswers(
  impl: PluginSiteCreateAnswerHandler,
  options: { pluginId: string },
): void {
  registerPluginService(PLUGIN_SITE_CREATE_ANSWERS, impl, { pluginId: options.pluginId })
}

/** The most answers one create carries, and the most bytes each may hold. */
const MAX_ANSWERS = 16
const MAX_ANSWER_BYTES = 2_000

/**
 * The create request's `answers` as `{ pluginId: answer }`, bounded: an
 * object of plain values only, at most {@link MAX_ANSWERS}, each small. Null
 * for none.
 */
export function readSiteCreateAnswers(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const answers: Record<string, unknown> = {}
  for (const [pluginId, answer] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_ANSWERS)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(pluginId) || answer == null) continue
    let size: number
    try {
      size = JSON.stringify(answer).length
    } catch {
      continue
    }
    if (size <= MAX_ANSWER_BYTES) answers[pluginId] = answer
  }
  return Object.keys(answers).length ? answers : null
}

/**
 * Hands each answer to the plugin that registered for it, when that plugin
 * runs on the new site (`enabledPluginIds`, the site's resolved set). Each
 * handler runs on its own; one that throws is reported through `onError` and
 * the rest still run. Never throws.
 */
export async function applySiteCreateAnswers(
  answers: Readonly<Record<string, unknown>> | null,
  site: SiteCreateAnswerSite,
  enabledPluginIds: readonly string[],
  onError: (pluginId: string, error: unknown) => void = () => undefined,
): Promise<string[]> {
  if (!answers) return []
  const enabled = new Set(enabledPluginIds)
  const applied: string[] = []
  for (const registration of resolvePluginServices(PLUGIN_SITE_CREATE_ANSWERS)) {
    const { pluginId } = registration
    if (!(pluginId in answers) || !enabled.has(pluginId) || applied.includes(pluginId)) continue
    try {
      await registration.impl.apply(answers[pluginId], site)
      applied.push(pluginId)
    } catch (error) {
      onError(pluginId, error)
    }
  }
  return applied
}
