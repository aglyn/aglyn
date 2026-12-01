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

// Each registry from its own module, not the `@aglyn/aglyn/server` barrel:
// boot needs three registries rather than the whole server surface, and a
// suite that stubs that barrel wholesale still loads these declarations
// against the real registries.
import {
  listPluginEventHandlers,
  registerPluginEventHandler,
} from '@aglyn/aglyn/plugin-manager/plugin-events'
import {
  listPluginUserErasers,
  registerPluginUserEraser,
} from '@aglyn/aglyn/plugin-manager/plugin-user-erasure'
import {
  listUsageAlertContributors,
  registerUsageAlertContributor,
} from '@aglyn/aglyn/plugin-manager/usage-alert-contributors'
import { registerPluginUsageMeter } from '@aglyn/aglyn/plugin-manager/plugin-usage-meters'
import { registerOperatorAlerts } from '@aglyn/aglyn/plugin-manager/operator-alerts'
import { registerStockPhotoPicker } from '@aglyn/aglyn/plugin-manager/stock-photo-provider'
import { registerPluginSiteStyleLooks } from '@aglyn/aglyn/plugin-manager/plugin-site-style-looks'
import { registerPluginPageContent } from '@aglyn/aglyn/plugin-manager/plugin-page-content'
import { listServerThemePresets } from '@aglyn/aglyn/plugin-manager/plugin-theme-presets'
import { AI_PLUGIN_ID, AI_USAGE_METER_ID } from './constants'
import { AI_BUILD_PARTLY_FAILED, AI_JOB_FAILED, AI_PROVIDER_UNAVAILABLE } from './operator-alerts'
import { registerAiDeclarations } from './declarations'

/** The provider-spend staff alerts' contributor id under the plugin. */
const AI_USAGE_ALERTS_ID = 'provider-spend'

/**
 * The plugin's SERVER declarations (AGL-2939): what the server must know
 * at boot, before any door of the plugin has been called. The two platform
 * events the plugin writes activity for — the AI add-on bought or dropped,
 * an `ai.*` permission moved — are raised by core billing and membership
 * routes that never load the plugin's API surface, so the subscriptions
 * have to be in place from the first request. So does the eraser: an
 * account erasure is a core route too, and a person's AI usage months sit
 * under each org, keyed by the uid, where no core delete reaches them. So
 * does the usage alert contributor (AGL-2984): the usage-alerts sweep is a
 * core cron, and it evaluates the plugin's staff alerts on provider spend for
 * every org it reads.
 *
 * Light at boot by construction: the writers behind the handlers are
 * imported when the first event arrives, and the alert rules when the sweep
 * first evaluates an org, not when the process starts, so the boot cost is
 * the registration and nothing that touches Firestore.
 */
export function registerAiServerDeclarations(): void {
  registerAiDeclarations()
  // Idempotent against each REGISTRY rather than a module flag, so a
  // registry reset (a spec) or a second module instance registers again.
  if (!listPluginEventHandlers('org.seatAddons.changed').includes(AI_PLUGIN_ID)) {
    registerPluginEventHandler(
      'org.seatAddons.changed',
      async ({ orgId, actor, before, after }) => {
        const { logAiAddonChanged } = await import('./activity/ai-activity')
        await logAiAddonChanged(orgId, actor, { before, after })
      },
      { pluginId: AI_PLUGIN_ID },
    )
    registerPluginEventHandler(
      'org.permissions.changed',
      async ({ orgId, actor, subject, permission, granted }) => {
        if (!permission.startsWith('ai.')) return
        const { logAiPermissionChanged } = await import('./activity/ai-activity')
        await logAiPermissionChanged(orgId, actor, { subject, permission, granted })
      },
      { pluginId: AI_PLUGIN_ID },
    )
  }
  // THE PLATFORM'S PER-SITE TOGGLE DOOR (AGL-4047). The collaborators card
  // sets every per-site key through the platform's generic door now, so this
  // plugin keeps its display copy (`aiPermissions` on the site's roster row,
  // which the native apps read) in step from the verdict that door wrote.
  if (!listPluginEventHandlers('host.member.permissions.changed').includes(AI_PLUGIN_ID)) {
    registerPluginEventHandler(
      'host.member.permissions.changed',
      async ({ hostId, memberId, permissions }) => {
        const { recordAiPermissionsOnRoster } = await import('./server/ai-host-permissions-roster')
        await recordAiPermissionsOnRoster(hostId, memberId, permissions)
      },
      { pluginId: AI_PLUGIN_ID },
    )
  }
  // THE PLATFORM'S BILLING EVENTS (AGL-3011). Subscribed at boot for the
  // same reason as the two above: they are raised by the billing webhook,
  // which never loads an AI door, and a workspace's overage standing moving
  // late is a workspace charged or refused against a fact we already had.
  //
  // The handler modules are imported when the first event arrives, so a
  // process that never receives one pays only for the registration.
  if (!listPluginEventHandlers('billing.invoice.paid').includes(AI_PLUGIN_ID)) {
    registerPluginEventHandler(
      'billing.invoice.paid',
      async (payload) => {
        const { onAiBillingInvoicePaid } = await import('./billing/ai-overage-events')
        await onAiBillingInvoicePaid(payload)
      },
      { pluginId: AI_PLUGIN_ID },
    )
    registerPluginEventHandler(
      'billing.invoice.failed',
      async (payload) => {
        const { onAiBillingInvoiceFailed } = await import('./billing/ai-overage-events')
        await onAiBillingInvoiceFailed(payload)
      },
      { pluginId: AI_PLUGIN_ID },
    )
    registerPluginEventHandler(
      'billing.invoice.closed',
      async (payload) => {
        const { onAiBillingInvoiceClosed } = await import('./billing/ai-overage-events')
        await onAiBillingInvoiceClosed(payload)
      },
      { pluginId: AI_PLUGIN_ID },
    )
    registerPluginEventHandler(
      'billing.dispute.opened',
      async (payload) => {
        const { onAiBillingDisputeOpened } = await import('./billing/ai-overage-events')
        await onAiBillingDisputeOpened(payload)
      },
      { pluginId: AI_PLUGIN_ID },
    )
    registerPluginEventHandler(
      'billing.paymentMethod.changed',
      async (payload) => {
        const { onAiBillingPaymentMethodChanged } = await import(
          './billing/ai-overage-events'
        )
        await onAiBillingPaymentMethodChanged(payload)
      },
      { pluginId: AI_PLUGIN_ID },
    )
  }
  // The plugin's meter in the monthly usage sweep: the month's provider spend
  // onto the rollup, the credits past the band onto the invoice, and — from
  // the cutover month (AGL-3011) — the close-out of what the plugin invoices
  // itself. Registered at boot because the sweep is a core cron, and declared
  // in `usageAxes` so the sweep refuses to bill a month without it. The same
  // registration again replaces itself.
  registerPluginUsageMeter({
    pluginId: AI_PLUGIN_ID,
    id: AI_USAGE_METER_ID,
    measure: async (context) => {
      const { measureAiMonth } = await import('./billing/ai-month-meter')
      return measureAiMonth(context)
    },
    closeMonth: async (context) => {
      const { closeAiMonth } = await import('./billing/ai-month-meter')
      await closeAiMonth(context)
    },
  })
  if (!listPluginUserErasers().includes(AI_PLUGIN_ID)) {
    registerPluginUserEraser(
      async (request) => {
        const { eraseAiUsageForUser } = await import('./usage/ai-usage-eraser')
        return eraseAiUsageForUser(request)
      },
      { pluginId: AI_PLUGIN_ID },
    )
  }
  // The platform provider account alert (AGL-3377), and a job failing or a
  // build finishing with parts failed on our side (AGL-3683), listed on
  // Staff → Operator alerts before the first one is raised.
  registerOperatorAlerts([AI_PROVIDER_UNAVAILABLE, AI_JOB_FAILED, AI_BUILD_PARTLY_FAILED], {
    pluginId: AI_PLUGIN_ID,
  })
  // The stock photo picker another plugin's draft writer asks for (AGL-3755):
  // an event's cover, chosen as a page's pictures are. The choosing loads on
  // the first pick; registering again replaces it.
  registerStockPhotoPicker(
    {
      pick: async (request) => {
        const { aiStockPhotoPick } = await import('./jobs/ai-stock-photo-picker')
        return aiStockPhotoPick(request)
      },
    },
    { pluginId: AI_PLUGIN_ID },
  )
  // The look each style starts a new site in (AGL-4049), and the site it
  // starts: Create site asks a style before it creates anything, and the 21
  // styles are this plugin's kinds of site. Asked on the create, so the look module loads then; the
  // built-in themes this deployment has are read at that moment too.
  registerPluginSiteStyleLooks(
    {
      look: async (styleId) => {
        const [{ aiSiteKind }, { aiSiteKindDefaultLook }] = await Promise.all([
          import('./model/ai-site-kinds'),
          import('./model/ai-site-look'),
        ])
        const kind = aiSiteKind(styleId)
        if (!kind) return null
        const presetIds = new Set(listServerThemePresets().map((preset) => preset.id))
        return aiSiteKindDefaultLook(kind, { presetIds }).theme
      },
      // The site the style's card pictures (2026-12-01), built from the same
      // page the picture is drawn from (`site-style-starters/`).
      starter: async (styleId) => {
        const { siteStyleStarter } = await import('./site-style-starters')
        return siteStyleStarter(styleId)
      },
      // The products and posts a store's or a blog's starter lists.
      records: async (styleId, site) => {
        const { writeSiteStyleStarterRecords } = await import('./site-style-starters/records.server')
        return writeSiteStyleStarterRecords(styleId, site)
      },
    },
    { pluginId: AI_PLUGIN_ID },
  )
  // Reading and draft-editing a page's elements for the public API
  // (AGL-4235): the platform's `/v1` door asks the core contract, and the only
  // server page editor is this plugin's edit rung. Asked on the request, so
  // the editor loads then; registering again replaces it.
  registerPluginPageContent(
    {
      read: async (input) => {
        const { aiPageContentService } = await import('./server/ai-page-content')
        return aiPageContentService.read(input)
      },
      editDraft: async (input) => {
        const { aiPageContentService } = await import('./server/ai-page-content')
        return aiPageContentService.editDraft(input)
      },
    },
    { pluginId: AI_PLUGIN_ID },
  )
  if (
    !listUsageAlertContributors().some(
      (contributor) =>
        contributor.pluginId === AI_PLUGIN_ID &&
        contributor.id === AI_USAGE_ALERTS_ID,
    )
  ) {
    registerUsageAlertContributor({
      pluginId: AI_PLUGIN_ID,
      id: AI_USAGE_ALERTS_ID,
      evaluate: async (context) => {
        const { evaluateAiUsageAlerts } = await import('./usage/ai-usage-alerts')
        await evaluateAiUsageAlerts(context)
      },
      quotaChecks: async (context) => {
        const { aiQuotaChecks } = await import('./usage/ai-quota-checks')
        return aiQuotaChecks(context)
      },
    })
  }
}

registerAiServerDeclarations()
