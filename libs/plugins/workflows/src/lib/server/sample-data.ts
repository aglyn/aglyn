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

import { siteInteractionDocument } from '@aglyn/aglyn/app-utils/site-interactions'
import type { PluginSampleDataProvider, SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'
import type { HostAction } from '../model/host-actions'

/**
 * Automation's sample data (AGL-4285): three automations a site owner
 * recognises — welcome a new contact, thank a customer after an order, tell
 * the team about a new message — so the Actions list shows what an
 * automation is on a new site.
 *
 * Every one is seeded SWITCHED OFF, and the engine never runs a sample even
 * if it is switched on (`isSampleAutomation`: the event runner, a page's
 * dispatch, the console's test run and a wait that ends all skip it), so a
 * sample cannot send an email, notify anybody or count a run. Its steps are
 * server steps only, which the published page never loads. Saving one in the
 * editor makes it the owner's, and from then on it runs like any other.
 *
 * No webhooks (a webhook posts to an outside address) and no run history (a
 * run that never happened is not one to show).
 */

type Doc = Record<string, unknown>

/** The sample automations, by fixed id. */
const AUTOMATIONS: ReadonlyArray<{ id: string; description: string; action: HostAction }> = [
  {
    id: 'sample-action-welcome-contact',
    description: 'Emails a short welcome to each new contact.',
    action: {
      name: 'Welcome a new contact',
      trigger: { event: 'contactCreated' },
      steps: [
        {
          type: 'sendEmail',
          subject: 'Welcome to {{site.name}}',
          body:
            'Hi {{firstName|there}},\n\nThanks for getting in touch. We are glad to have you, ' +
            'and we will be in touch soon with news and offers.\n\nThe {{site.name}} team',
        },
      ],
      enabled: false,
    },
  },
  {
    id: 'sample-action-thank-order',
    description: 'Thanks a customer once their order is paid.',
    action: {
      name: 'Thank a customer after an order',
      trigger: { event: 'orderPaid' },
      steps: [
        {
          type: 'sendEmail',
          subject: 'Thank you for your order',
          body:
            'Hi {{firstName|there}},\n\nThank you for shopping with {{site.name}}. ' +
            'We are getting your order ready and will let you know when it is on its way.',
        },
      ],
      enabled: false,
    },
  },
  {
    id: 'sample-action-new-message-alert',
    description: 'Tells the site’s team when someone sends a message.',
    action: {
      name: 'Tell the team about a new message',
      trigger: { event: 'formSubmission' },
      steps: [
        {
          type: 'notifyAdmins',
          title: 'New message from {{name}}',
          body: 'Someone filled in a form on the site. Open the Inbox to reply.',
        },
      ],
      enabled: false,
    },
  },
]

/** Every sample automation, by path. Pure, so a spec reads exactly what a seed writes. */
export function workflowsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  return AUTOMATIONS.map(({ id, description, action }, index) => {
    const at = Timestamp.fromMillis(ago(5 - index))
    return {
      path: `hosts/${site.hostId}/actions/${id}`,
      data: {
        // The stored shape the editor and the recipe installer write.
        ...siteInteractionDocument(action),
        // Off, whatever the shape's default: a sample never runs.
        enabled: false,
        description,
        createdAt: at,
        updatedAt: at,
        createdBy: site.uid,
      },
    }
  })
}

/** Automation's provider behind core's `core.sample-data`. */
export function workflowsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const actionsOf = (hostId: string) => firestore().collection('hosts').doc(hostId).collection('actions')
  return {
    label: 'Automations',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(workflowsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    remove: async (scope) => deleteSampleDocs(actionsOf(scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(actionsOf(scope.hostId)),
  }
}
