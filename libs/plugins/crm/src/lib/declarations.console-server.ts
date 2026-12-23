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

// The registry's own module, not the data layer's barrel: boot needs one
// registry, not the whole server surface.
import { registerLazyPluginSampleData } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import {
  type ApiV1ResourceHandler,
  registerApiV1Resource,
  registerApiV1UsageFigures,
} from '@aglyn/tenant-data-admin/server/api-v1-resources'
import {
  listPluginMembershipDetachers,
  registerPluginMembershipDetacher,
} from '@aglyn/aglyn/plugin-manager/plugin-membership-detach'
import { registerPluginPersonRecordsEraser } from '@aglyn/aglyn/plugin-manager/plugin-person-erasure'
import { registerPluginTransferResource } from '@aglyn/aglyn/plugin-manager/plugin-transfer-resources'
import { registerPluginSearchSources } from '@aglyn/aglyn/plugin-manager/plugin-search-sources'
import { CRM_SEARCH_SOURCES } from './model/crm-search-sources'
import {
  registerPluginResourceDraftWriter,
  type PluginResourceDraftWriter,
} from '@aglyn/aglyn/plugin-manager/plugin-resource-drafts'
import { BUNDLE_ID } from './constants/bundle-common'
import {
  checkCrmFieldSetup,
  checkCrmPipelineSetup,
  CRM_FIELD_SETUP_RESOURCE,
  CRM_PIPELINE_SETUP_RESOURCE,
} from './model/crm-setup-content'
import { checkCrmPicklistValuesSetup, CRM_PICKLIST_VALUES_SETUP_RESOURCE } from './model/crm-picklist-setup-content'
import { registerCrmSetupAiCapabilities } from './server/crm-setup-ai-capabilities'
import { crmTransferPlanGate, registerCrmTransferResources } from './transfer/register'
import {
  CRM_EMAIL_TEMPLATE_PACKAGE_RULES,
  CRM_EMAIL_TEMPLATES_TRANSFER_KEY,
  crmEmailTemplateDependencies,
  remapCrmEmailTemplateIds,
  type CrmEmailTemplatePackageContent,
} from './transfer/email-templates-package'

type CrmSetupWriters = typeof import('./server/crm-setup-writers.server')
let setupLoading: Promise<CrmSetupWriters> | null = null

/** The CRM's setup writers over the Admin SDK (AGL-3746), loaded on their first read or write. */
function setupWriters(): Promise<CrmSetupWriters> {
  setupLoading ??= import('./server/crm-setup-writers.server').catch((error: unknown) => {
    setupLoading = null
    throw error
  })
  return setupLoading
}

/**
 * A setup writer as boot registers it: the check is pure and answers at once;
 * the hooks that read or write load the Admin SDK half on first use.
 */
function lazySetupWriter(
  check: (content: Readonly<Record<string, unknown>>) => ReturnType<PluginResourceDraftWriter['check']>,
  writer: (module: CrmSetupWriters) => PluginResourceDraftWriter,
): PluginResourceDraftWriter {
  return {
    check: (content) => check(content),
    refusal: async (context) => writer(await setupWriters()).refusal(context),
    read: async (context) => writer(await setupWriters()).read(context),
    write: async (request) => writer(await setupWriters()).write(request),
  }
}

/** The `crm-pipeline` writer as boot registers it. */
export const lazyCrmPipelineSetupWriter = lazySetupWriter(
  checkCrmPipelineSetup,
  (module) => module.crmPipelineSetupWriter,
)

/** The `crm-field` writer as boot registers it. */
export const lazyCrmFieldSetupWriter = lazySetupWriter(
  checkCrmFieldSetup,
  (module) => module.crmFieldSetupWriter,
)

/** The `crm-picklist-values` writer as boot registers it (AGL-3756). */
export const lazyCrmPicklistValuesSetupWriter = lazySetupWriter(
  checkCrmPicklistValuesSetup,
  (module) => module.crmPicklistValuesSetupWriter,
)

/** The email templates package's server half (AGL-3535), loaded when an import or export first asks. */
const templatesPackage = async () =>
  (await import('./transfer/email-templates-package.server')).createCrmEmailTemplatesPackage()

/**
 * The plan feature every CRM resource of `/v1` needs, and the sentence its
 * refusal says (AGL-2611, AGL-2851): the whole CRM is included from
 * Starter, so a Free workspace reads and changes none of it over the API. A
 * capture still records people on every plan; working them is the CRM.
 */
const CRM_SUITE = {
  feature: 'crm',
  message:
    'The CRM — contacts, leads, companies, deals, tasks, pipelines, ' +
    'activities and email templates — is not included in this organization’s plan',
} as const

/**
 * The CRM's resources on the customer REST API, each handler loaded with the
 * first request for it. In the order the API root lists them: the people
 * first, then the records a team keeps about them, then a site's leads
 * (`/v1/leads?siteId=`, a top-level path with the site as a parameter), then
 * the letters sent from a record (AGL-2658).
 */
const CRM_API_V1_RESOURCES: ReadonlyArray<readonly [string, ApiV1ResourceHandler]> = [
  ['contacts', async (...args) => (await import('./server/api-v1/contacts')).handleContacts(...args)],
  ['companies', async (...args) => (await import('./server/api-v1/crm-companies')).handleCompanies(...args)],
  ['pipelines', async (...args) => (await import('./server/api-v1/crm-pipelines')).handlePipelines(...args)],
  ['deals', async (...args) => (await import('./server/api-v1/crm-deals')).handleDeals(...args)],
  ['tasks', async (...args) => (await import('./server/api-v1/crm-tasks')).handleTasks(...args)],
  ['activities', async (...args) => (await import('./server/api-v1/crm-activities')).handleActivities(...args)],
  ['leads', async (...args) => (await import('./server/api-v1/crm-leads')).handleLeads(...args)],
  [
    'email-templates',
    async (...args) => (await import('./server/api-v1/crm-email-templates')).handleEmailTemplates(...args),
  ],
]

/**
 * The CRM's CONSOLE-ONLY server declarations, named under
 * `consoleServerDeclarations` in `plugins.config.json` and run at the
 * console's boot.
 *
 * It serves the CRM's resources of `/v1` (AGL-2606): the console's router
 * owns the pipeline in front of them — the key, the plan's API access, the
 * quota, the rate limit, the error envelope — and hands every request under
 * `/v1/contacts`, `/v1/deals` and the rest to the CRM once the key is
 * authenticated and the organization's plan carries the CRM. Each resource
 * brings its description for the API's OpenAPI document, and the CRM's
 * records band and collection sizes join `GET /v1/usage`. The API is the
 * console's alone, so the tenant runtime does not register them.
 *
 * It registers the server half of the CRM's import and export resources
 * (`transfer/register.ts`).
 *
 * It also clears a removed container off the CRM's records: a campaign is
 * deleted from the console, and its owner asks every plugin's membership
 * detacher first (`server/container-detach.ts`).
 *
 * Light at boot: each resource's module is imported with its first request,
 * the descriptions when the document is first built, and the usage reader
 * with the first usage call.
 * Registering again replaces this plugin's own entries, so a second call (a
 * hot reload, a spec) is harmless.
 */
export function registerCrmConsoleServerDeclarations(): void {
  // Email templates in a workspace package (AGL-3535).
  registerPluginTransferResource(
    CRM_EMAIL_TEMPLATES_TRANSFER_KEY,
    {
      items: async (ctx) => (await templatesPackage()).items(ctx),
      dependencies: (item) => crmEmailTemplateDependencies(item as CrmEmailTemplatePackageContent),
      remapIds: (item, idMap) => remapCrmEmailTemplateIds(item as CrmEmailTemplatePackageContent, idMap),
      readItems: async (ctx, ids) => (await templatesPackage()).readItems(ctx, ids),
      writeItems: async (ctx, items, writer) => (await templatesPackage()).writeItems(ctx, items as never, writer),
      revertItems: async (ctx, steps) => (await templatesPackage()).revertItems(ctx, steps as never),
      problems: async (ctx, write) => (await templatesPackage()).problems(ctx, write as never),
      rules: CRM_EMAIL_TEMPLATE_PACKAGE_RULES,
      planGate: crmTransferPlanGate('email templates'),
    },
    { pluginId: BUNDLE_ID },
  )
  // A new site's sample contacts, companies, leads, deals, tasks and
  // activities (AGL-4285), and their removal. Loaded with the first seed or
  // removal.
  registerLazyPluginSampleData(
    'Contacts, companies, leads, deals and tasks',
    async () => (await import('./server/sample-data')).crmSampleDataProvider(),
    { pluginId: BUNDLE_ID },
  )
  // The record system's share of a person erasure (AGL-2623, AGL-3080): it
  // names the person's contacts before anybody erases, and erases them, their
  // satellites and their lead after everybody else. Required, and loaded with
  // the first erasure.
  registerPluginPersonRecordsEraser(
    {
      locate: async (target) => (await import('./server/person-eraser')).crmPersonEraser().locate(target),
      erase: async (request) => (await import('./server/person-eraser')).crmPersonEraser().erase(request),
    },
    { pluginId: BUNDLE_ID },
  )
  for (const [resource, handle] of CRM_API_V1_RESOURCES) {
    registerApiV1Resource(
      resource,
      {
        handle,
        entitlement: CRM_SUITE,
        describe: async () =>
          (await import('./server/api-v1/openapi')).CRM_API_V1_DESCRIPTIONS[resource],
      },
      { pluginId: BUNDLE_ID },
    )
  }
  registerApiV1UsageFigures(
    async (ctx) => (await import('./server/api-v1/usage')).crmUsageFigures(ctx),
    { pluginId: BUNDLE_ID },
  )
  // The CRM's setup an AI build asks for (AGL-3746): a pipeline and a custom
  // field, saved by these writers under the CRM's rules, and the operations
  // the build plans for them. The console runs AI jobs (AGL-3026).
  registerPluginResourceDraftWriter(CRM_PIPELINE_SETUP_RESOURCE, lazyCrmPipelineSetupWriter, { pluginId: BUNDLE_ID })
  registerPluginResourceDraftWriter(CRM_FIELD_SETUP_RESOURCE, lazyCrmFieldSetupWriter, { pluginId: BUNDLE_ID })
  registerPluginResourceDraftWriter(CRM_PICKLIST_VALUES_SETUP_RESOURCE, lazyCrmPicklistValuesSetupWriter, {
    pluginId: BUNDLE_ID,
  })
  registerCrmSetupAiCapabilities()
  // What the CRM imports and exports (AGL-3527): each resource's module
  // loads with the first transfer that asks for it.
  registerCrmTransferResources(BUNDLE_ID)
  // A removed container — a deleted campaign — comes off every lead and every
  // contact facet naming it, before its owner removes it (AGL-3080).
  if (!listPluginMembershipDetachers().includes(BUNDLE_ID)) {
    registerPluginMembershipDetacher(
      async (request) => (await import('./server/container-detach')).crmContainerDetacher(request),
      { pluginId: BUNDLE_ID },
    )
  }
  // What the native apps' one box finds in the record system (AGL-3943): the
  // palette's own six groups, under the gates the CRM's console extension
  // puts on them.
  registerPluginSearchSources(CRM_SEARCH_SOURCES, {
    pluginId: BUNDLE_ID,
    featureFlag: 'crm',
    permission: 'data.manage',
  })
}
