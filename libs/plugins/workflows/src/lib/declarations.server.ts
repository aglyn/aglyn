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

// The registry from its own module, not the runtime barrel: boot needs the
// registry and nothing else, and the barrel reaches the data layer.
import {
  type HostEventListener,
  registerHostEventListener,
} from '@aglyn/tenant-runtime/host-event-listeners'
import { registerVariableComputer } from '@aglyn/aglyn/plugin-manager/computed-variables'
import { registerPluginDependentsSource } from '@aglyn/aglyn/plugin-manager/plugin-dependents'
import {
  registerPluginRecordIndex,
  type PluginRecordIndex,
} from '@aglyn/aglyn/plugin-manager/plugin-record-index'
import { registerPluginTransferResource } from '@aglyn/aglyn/plugin-manager/plugin-transfer-resources'
import { registerPluginSearchSources } from '@aglyn/aglyn/plugin-manager/plugin-search-sources'
import { registerLazyPluginSampleData } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { WORKFLOWS_SEARCH_SOURCES } from './model/workflows-search-sources'
import { BUNDLE_ID } from './constants/bundle-common'
import {
  ORG_AUTOMATION_PACKAGE_RULES,
  ORG_AUTOMATIONS_TRANSFER_KEY,
  orgAutomationDependencies,
  rawOrgAutomationContent,
  remapOrgAutomationIds,
} from './transfer/org-automations-package'

/** The org automations package's server half (AGL-3535), loaded when an import or export first asks. */
const automationsPackage = async () =>
  (await import('./transfer/org-automations-package.server')).createOrgAutomationsPackage()

/**
 * The automation engine, as the runtime hears it.
 *
 * Light by construction: the engine is imported when the first event
 * arrives, not when the process starts, so a process that never sees an
 * event pays for this object and nothing else.
 */
export const workflowsHostEventListener: HostEventListener = {
  async onEvent(hostId, event, payload, context) {
    const [{ runEventAutomations }, { withRunTriggerActor }] = await Promise.all([
      import('./engine/run-event-automations'),
      import('./engine/run-trigger-actor'),
    ])
    // Every run this event causes records who caused it (AGL-3376).
    return await withRunTriggerActor(context?.actor, () =>
      runEventAutomations(hostId, event, payload),
    )
  },
  async onDispatch(hostId, automationId, event, payload, context) {
    const [{ runSingleAction }, { withRunTriggerActor }] = await Promise.all([
      import('./engine/run-event-actions'),
      import('./engine/run-trigger-actor'),
    ])
    // A page-fired automation is always a visitor on the published page.
    return await withRunTriggerActor(context?.actor ?? { kind: 'visitor' }, () =>
      runSingleAction(hostId, automationId, event, payload),
    )
  },
}

/**
 * The plugin's SERVER declarations: what the server must know at boot,
 * before any door of the plugin has been called.
 *
 * The engine's host-event listener, because the doors that raise the events
 * mostly never load this plugin. A form submission and a page view are core
 * routes; a contact captured by a Stripe webhook is a core capture door. Each
 * calls `emitHostEvent`, and the listener has to be registered before the
 * first of them arrives — which is what running this from both apps'
 * `instrumentation.ts` gives.
 *
 * The indexes of the site's workflows, webhooks and actions, so another
 * surface — an AI job — reads them without reaching for this plugin's
 * collections; the workflows that call a function, which the "Used by"
 * scan asks this plugin for; and the site variables a workflow computes,
 * which every published page's compose asks for.
 *
 * Also called from the plugin's own API register functions, so a process
 * whose boot did not run it still registers the listener the first time a
 * plugin door loads. Registering twice replaces in place.
 */
export function registerWorkflowsServerDeclarations(): void {
  // Org automations in a workspace package (AGL-3535).
  registerPluginTransferResource(
    ORG_AUTOMATIONS_TRANSFER_KEY,
    {
      items: async (ctx) => (await automationsPackage()).items(ctx),
      dependencies: (item) => orgAutomationDependencies(rawOrgAutomationContent(item)),
      remapIds: (item, idMap) => remapOrgAutomationIds(rawOrgAutomationContent(item), idMap),
      readItems: async (ctx, ids) => (await automationsPackage()).readItems(ctx, ids),
      writeItems: async (ctx, items, writer) => (await automationsPackage()).writeItems(ctx, items as never, writer),
      revertItems: async (ctx, steps) => (await automationsPackage()).revertItems(ctx, steps as never),
      problems: async (ctx, write) => (await automationsPackage()).problems(ctx, write as never),
      referenceTargets: async (ctx, kinds) => (await automationsPackage()).referenceTargets(ctx, kinds),
      rules: ORG_AUTOMATION_PACKAGE_RULES,
    },
    { pluginId: BUNDLE_ID },
  )
  registerHostEventListener(BUNDLE_ID, workflowsHostEventListener)
  // The readers and the Admin SDK arrive with the first read, not with the boot.
  registerPluginRecordIndex('workflow', lazyIndex('workflowRecordIndex'), { pluginId: BUNDLE_ID })
  registerPluginRecordIndex('webhook', lazyIndex('webhookRecordIndex'), { pluginId: BUNDLE_ID })
  registerPluginRecordIndex('action', lazyIndex('actionRecordIndex'), { pluginId: BUNDLE_ID })
  registerPluginDependentsSource(
    {
      kinds: ['function'],
      find: async (request) =>
        (await import('./server/workflow-dependents')).findFunctionDependents(request),
    },
    { pluginId: BUNDLE_ID },
  )
  registerVariableComputer(
    {
      prepare: async (hostId) =>
        (await import('./server/workflow-variables')).prepareWorkflowVariables(hostId),
    },
    { pluginId: BUNDLE_ID },
  )
  // What the native apps' one box finds in a site's automation (AGL-3943):
  // the palette's own group, under the extension's plan flag. Plain data, so
  // registering it in the tenant process too costs nothing.
  registerPluginSearchSources(WORKFLOWS_SEARCH_SOURCES, { pluginId: BUNDLE_ID, featureFlag: 'workflows' })
  // A new site's sample automations (AGL-4285), and their removal. Here, not
  // in a console-server registrar this plugin does not have: the console's
  // server loads these declarations too, and the provider's code loads only
  // with the first seed or removal.
  registerLazyPluginSampleData(
    'Automations',
    async () => (await import('./server/sample-data')).workflowsSampleDataProvider(),
    { pluginId: BUNDLE_ID },
  )
}

type IndexName = 'workflowRecordIndex' | 'webhookRecordIndex' | 'actionRecordIndex'

function lazyIndex(name: IndexName): PluginRecordIndex {
  const load = async () => (await import('./server/automation-record-index'))[name]
  return {
    list: async (request) => (await load()).list(request),
    get: async (request) => (await load()).get(request),
  }
}
