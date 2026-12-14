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

// The registry's own module, not the data layer's barrel: boot needs the
// registry, not the whole server surface.
import { registerApiV1SiteResource } from '@aglyn/tenant-data-admin/server/api-v1-resources'
import { registerPluginTransferResource } from '@aglyn/aglyn/plugin-manager/plugin-transfer-resources'
import { registerPluginConsoleCron } from '@aglyn/aglyn/plugin-manager/plugin-console-crons'
import { registerLazyPluginSampleData } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { BUNDLE_ID } from './constants/bundle-common'
import { registerFormsRecordRoutes } from './model/forms-record-routes'
import {
  FORM_SUBMISSIONS_MATCH_KEYS,
  FORM_SUBMISSIONS_TRANSFER_KEY,
} from './transfer/form-submissions-transfer-key'
import type { FormSubmissionsTransferResource } from './transfer/form-submissions-transfer'

/**
 * The submissions resource over the console's Admin SDK, built with the first
 * export that asks — the resource, `firebase-admin` and the Admin app load
 * then, never at boot.
 */
async function formSubmissionsTransfer(): Promise<FormSubmissionsTransferResource> {
  return (await import('./transfer/form-submissions-transfer.server')).adminFormSubmissionsTransferResource()
}

/**
 * The forms plugin's CONSOLE-ONLY server declarations, named under
 * `consoleServerDeclarations` in `plugins.config.json` and run at the
 * console's boot. The tenant runtime registers none of it.
 *
 * It serves a site's form submissions on the customer REST API,
 * `/v1/sites/{siteId}/form-submissions/…`: the console's router owns the
 * pipeline in front — the key, the plan's API access, the quota, the rate
 * limit, the error envelope — and the site's ownership, and hands every
 * request under the resource here. No plan feature is named: submissions are
 * read and marked on every plan, as they always were. The resource brings its
 * description for the API's OpenAPI document.
 *
 * It also answers the export of a site's submissions (`forms.submissions`,
 * export only — see `transfer/form-submissions-transfer.ts`): the console's
 * transfer routes gate the reader on the site and read through these hooks.
 *
 * Light at boot: the handler is imported with its first request and the
 * description when the document is first built, and the transfer resource
 * with the first export; only its match keys are read at registration.
 * Registering again replaces this plugin's own entries.
 */
export function registerFormsConsoleServerDeclarations(): void {
  // A new site's sample inbox messages (AGL-4285), and their removal.
  // Loaded with the first seed or removal.
  registerLazyPluginSampleData(
    'A form and Inbox messages',
    async () => (await import('./server/sample-data')).formsSampleDataProvider(),
    { pluginId: BUNDLE_ID },
  )
  // Files attached to a form that was never sent (AGL-4098): deleted a day
  // after their latest upload, with the key's record. Once a day the same job
  // deletes the replies a deleted submission left behind (AGL-4276): the
  // native apps delete a submission without asking the server to.
  registerPluginConsoleCron(
    {
      id: 'forms-upload-sweep',
      label: 'Unsent form files',
      drives:
        'Deletes the files a visitor attached to a form and never sent, a day after the last one went up, and once a day the replies a deleted submission left behind. If it stops, those files and replies stay.',
      run: async (context) => {
        const [{ defaultFormUploadSweepDeps, sweepFormUploads }, { sweepSubmissionRemnants }] = await Promise.all([
          import('./server/form-upload-sweep'),
          import('./server/submission-remnants'),
        ])
        const deps = defaultFormUploadSweepDeps()
        const uploads = await sweepFormUploads(deps, context)
        const remnants = await sweepSubmissionRemnants(deps.firestore(), context)
        return { ...uploads, ...remnants }
      },
    },
    { pluginId: BUNDLE_ID },
  )
  // A form's console address on the server too, so a server route that names a
  // form someone else made (an AI job's draft, AGL-3854) links it through the
  // record-route seam rather than spelling this plugin's path.
  registerFormsRecordRoutes()
  registerApiV1SiteResource(
    'form-submissions',
    {
      handle: async (...args) =>
        (await import('./server/api-v1/form-submissions')).handleFormSubmissions(...args),
      describe: async () =>
        (await import('./server/api-v1/openapi')).FORM_SUBMISSIONS_API_V1_DESCRIPTION,
    },
    { pluginId: BUNDLE_ID },
  )
  registerPluginTransferResource(
    FORM_SUBMISSIONS_TRANSFER_KEY,
    {
      matchKeys: FORM_SUBMISSIONS_MATCH_KEYS,
      fields: async (ctx) => (await formSubmissionsTransfer()).fields(ctx),
      count: async (ctx, options) => (await formSubmissionsTransfer()).count(ctx, options),
      readPage: async (ctx, cursor, fieldIds, options) =>
        (await formSubmissionsTransfer()).readPage(ctx, cursor, fieldIds, options),
      lookup: async (ctx, requests) => (await formSubmissionsTransfer()).lookup(ctx, requests),
    },
    { pluginId: BUNDLE_ID },
  )
}
