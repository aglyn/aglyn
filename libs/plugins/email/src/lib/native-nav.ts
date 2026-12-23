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
  type NativeNavRow,
  nativeNavHubSection,
  nativeNavIcon,
  nativeNavRef,
} from '@aglyn/aglyn/app-utils/native-nav'
import type { NativeLinkRoute } from '@aglyn/aglyn/app-utils/native-links'

/**
 * Emails in the native apps' navigation (AGL-3943): the rows this plugin
 * adds to the manifest the shells draw, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * Imports only the core's plain nav module, so the native contracts read it.
 */

/**
 * The row at either scope. The workspace's opens the console's org page
 * (`orgNavItems`, `/[orgSlug]/emails`), the site's the site's hub; both list
 * the same sections under the same ids.
 */
function row(scope: 'org' | 'host', order: number): NativeNavRow {
  return {
    id: 'emails',
    label: 'Emails',
    icon: nativeNavIcon('envelope', 'mail'),
    screen: 'email.messages',
    pluginId: 'email',
    // The org tab strip asks the extension's permission (plugin.ts).
    ...(scope === 'org' ? { permissions: ['data.manage'] } : {}),
    order,
    sections: [
      nativeNavHubSection(scope, '/emails', 'messages', 'Messages', 'email.messages'),
      nativeNavHubSection(scope, '/emails', 'templates', 'Templates', 'email.templates'),
      nativeNavHubSection(scope, '/emails', 'audiences', 'Audiences', 'email.audiences'),
      nativeNavHubSection(scope, '/emails', 'topics', 'Topics', 'email.topics'),
      nativeNavHubSection(scope, '/emails', 'sending', 'Sending', 'email.sending'),
      nativeNavHubSection(scope, '/emails', 'consent-groups', 'Consent groups', 'email.consent-groups'),
      nativeNavHubSection(scope, '/emails', 'suppressions', 'Suppressions', 'email.suppressions'),
    ],
    docs: '/marketing-and-automation/email-campaigns/overview',
    console: nativeNavRef(scope === 'org' ? 'orgPluginTab' : 'hostPluginTab', '/emails'),
  }
}

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  { list: 'workspace', group: 'workspace', row: row('org', 40) },
  { list: 'site', group: 'customers', row: row('host', 30) },
]

/** An email template, the console's "New template" on the workspace's Emails → Templates. */
export const NATIVE_NAV_CREATE: readonly NativeNavCreateContribution[] = [
  {
    scope: 'workspace',
    item: {
      id: 'emailTemplate',
      label: 'Email template',
      icon: nativeNavIcon('envelope', 'mail'),
      screen: 'email.templates',
      params: { new: '1' },
      pluginId: 'email',
      permission: 'data.manage',
      order: 30,
      console: nativeNavRef('orgPluginSection', '/emails/templates'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'email', id: 'email.page', path: '/emails', screen: 'email.messages' },
  { plugin: 'email', id: 'email.messages-page', path: '/emails/messages', screen: 'email.messages' },
  { plugin: 'email', id: 'email.templates-page', path: '/emails/templates', screen: 'email.templates' },
  { plugin: 'email', id: 'email.audiences-page', path: '/emails/audiences', screen: 'email.audiences' },
  { plugin: 'email', id: 'email.topics-page', path: '/emails/topics', screen: 'email.topics' },
  { plugin: 'email', id: 'email.sending-page', path: '/emails/sending', screen: 'email.sending' },
  { plugin: 'email', id: 'email.suppressions-page', path: '/emails/suppressions', screen: 'email.suppressions' },
  { plugin: 'email', id: 'email.message-page', path: '/emails/messages/:message', screen: 'email.messages' },
  { plugin: 'email', id: 'email.list-page', path: '/emails/audiences/:list', screen: 'email.audiences' },
  // One email's composer and one audience's settings (`…/edit`): the same screens, opened on that record's edit.
  { plugin: 'email', id: 'email.message-edit-page', path: '/emails/messages/:message/:edit(edit)', screen: 'email.messages' },
  { plugin: 'email', id: 'email.list-edit-page', path: '/emails/audiences/:list/:edit(edit)', screen: 'email.audiences' },
  // One template's, one topic's and one sending domain's own pages, and the Consent groups section.
  { plugin: 'email', id: 'email.template-page', path: '/emails/templates/:id', screen: 'email.template' },
  { plugin: 'email', id: 'email.topic-page', path: '/emails/topics/:id', screen: 'email.topic' },
  { plugin: 'email', id: 'email.sending-domain-page', path: '/emails/sending/:domain', screen: 'email.sending-domain' },
  { plugin: 'email', id: 'email.consent-groups-page', path: '/emails/consent-groups', screen: 'email.consent-groups' },
  // The workspace's page for one site's suppression list (`/{org}/emails/suppressions/{hostId}`).
  { plugin: 'email', id: 'email.site-suppressions-page', path: '/emails/suppressions/:hostId', screen: 'email.suppressions', scope: 'workspace' },
]
