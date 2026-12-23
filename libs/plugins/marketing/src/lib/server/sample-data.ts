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

import { nameSearchFields } from '@aglyn/aglyn/app-utils/name-search'
import {
  SAMPLE_DATA_NOTE,
  type PluginSampleDataProvider,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'
import {
  CAMPAIGN_SEND_CONTAINER_FIELD,
  CAMPAIGN_SEND_HOST_FIELD,
  CAMPAIGN_SENDS_COLLECTION,
  EMAIL_CAMPAIGNS_COLLECTION,
  campaignHostScope,
  campaignSendVisibleTo,
  campaignSiteVisibleTo,
} from '../model/campaign-container'
import { campaignContainerSearchFields, campaignSendSearchFields } from '../model/campaign-list-query'
import type { HostExperiment } from '../model/experiments'
import { overlayDraftFromProposal } from '../model/overlay-drafts'

/**
 * Marketing's sample data (AGL-4285): one campaign holding one DRAFT email
 * aimed at the sample list, one announcement bar that is switched off and
 * one A/B test of subject lines that is a draft, so Campaigns, Messages,
 * Bars and popups and A/B tests show what they hold on a new site.
 *
 * Inert by construction, and guarded besides:
 *
 * - The email is `status: 'draft'`, never `scheduled`, so the scheduled
 *   processor never reads it; the processor skips a sample anyway, and the
 *   send route refuses to schedule or send one (`SAMPLE_RECORD_REFUSAL`).
 *   Its audience is the email plugin's sample list, whose members are all at
 *   the sample domain, which a send leaves out of every audience.
 * - The campaign has no dates and no UTM labels, so it credits no conversion.
 * - The bar is `enabled: false` and the test `status: 'draft'`; the site's
 *   overlay and experiment reads leave a sample out even if one is switched
 *   on, so neither ever shows on the live site.
 * - Figures and the workspace package leave samples out.
 */

type Doc = Record<string, unknown>

/**
 * The email plugin's sample list (`SAMPLE_EMAIL_LIST_ID` there): named here
 * by its fixed id rather than imported, since a plugin never imports another.
 * Absent when that plugin is off, which leaves this draft aimed at nothing.
 */
export const SAMPLE_LIST_ID = 'sample-list-customers'

export const SAMPLE_CAMPAIGN_ID = 'sample-campaign-spring'
export const SAMPLE_EMAIL_ID = 'sample-email-spring-news'
export const SAMPLE_OVERLAY_ID = 'sample-overlay-bar'
export const SAMPLE_EXPERIMENT_ID = 'sample-experiment-subject'

/** Every sample document, by path. Pure, so a spec reads exactly what a seed writes. */
export function marketingSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const createdAtMs = ago(6)
  const campaignName = 'Spring newsletter (sample)'
  const subject = 'Spring is here: new arrivals and an event'
  const docs: Array<{ path: string; data: Doc }> = [
    {
      path: `orgs/${site.orgId}/${EMAIL_CAMPAIGNS_COLLECTION}/${SAMPLE_CAMPAIGN_ID}`,
      data: {
        name: campaignName,
        ...campaignContainerSearchFields(campaignName),
        listIds: [SAMPLE_LIST_ID],
        visibleTo: campaignSiteVisibleTo(site.hostId),
        createdAtMs,
        createdBy: site.uid,
      },
    },
    {
      path: `orgs/${site.orgId}/${CAMPAIGN_SENDS_COLLECTION}/${SAMPLE_EMAIL_ID}`,
      data: {
        [CAMPAIGN_SEND_HOST_FIELD]: site.hostId,
        visibleTo: campaignSendVisibleTo(site.hostId),
        [CAMPAIGN_SEND_CONTAINER_FIELD]: SAMPLE_CAMPAIGN_ID,
        displayName: 'Spring news (sample)',
        subject,
        ...campaignSendSearchFields(subject),
        preheader: 'New arrivals, a spring event and a thank-you.',
        body:
          'Hello {{contact.firstName}},\n\n' +
          'Spring is here, and so are our new arrivals. Join us for our spring event next month.\n\n' +
          `(${SAMPLE_DATA_NOTE})`,
        audience: 'list',
        listId: SAMPLE_LIST_ID,
        status: 'draft',
        createdAtMs,
        draftedAt: Timestamp.fromMillis(createdAtMs),
        draftedBy: site.uid,
      },
    },
  ]

  const bar = overlayDraftFromProposal('bar', {
    name: 'Free shipping bar (sample)',
    text: 'Free shipping on orders over $50 this week.',
  })
  if (bar) {
    docs.push({
      path: `hosts/${site.hostId}/overlays/${SAMPLE_OVERLAY_ID}`,
      data: {
        ...bar,
        // Switched off, whatever the draft builder says: a sample never shows.
        enabled: false,
        name: bar.name ?? 'Free shipping bar (sample)',
        createdAt: Timestamp.fromMillis(ago(5)),
        updatedAt: Timestamp.fromMillis(ago(5)),
        createdBy: site.uid,
      },
    })
  }

  const experiment: HostExperiment = {
    name: 'Newsletter subject line (sample)',
    status: 'draft',
    target: 'email',
    variants: [
      { id: 'a', name: 'A (control)', weight: 1, subject },
      { id: 'b', name: 'B', weight: 1, subject: 'Our spring event is coming. Save the date' },
    ],
    goal: { event: 'formSubmission' },
  }
  docs.push({
    path: `hosts/${site.hostId}/experiments/${SAMPLE_EXPERIMENT_ID}`,
    data: {
      ...experiment,
      ...nameSearchFields(experiment.name),
      createdAt: Timestamp.fromMillis(ago(4)),
      updatedAt: Timestamp.fromMillis(ago(4)),
      createdBy: site.uid,
    },
  })
  return docs
}

/** Marketing's provider behind core's `core.sample-data`. */
export function marketingSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const queries = (orgId: string, hostId: string): FirebaseFirestore.Query[] => {
    const db = firestore()
    const org = db.collection('orgs').doc(orgId)
    const host = db.collection('hosts').doc(hostId)
    return [
      org.collection(CAMPAIGN_SENDS_COLLECTION).where(CAMPAIGN_SEND_HOST_FIELD, '==', hostId),
      org.collection(EMAIL_CAMPAIGNS_COLLECTION).where('visibleTo', 'array-contains', campaignHostScope(hostId)),
      host.collection('overlays'),
      host.collection('experiments'),
    ]
  }
  return {
    label: 'A draft campaign, a bar and an A/B test',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(marketingSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      let removed = 0
      for (const query of queries(scope.orgId, scope.hostId)) removed += await deleteSampleDocs(query, firestore())
      return removed
    },
    async count(scope) {
      const counts = await Promise.all(queries(scope.orgId, scope.hostId).map((query) => countSampleDocs(query)))
      return counts.reduce((sum, count) => sum + count, 0)
    },
  }
}
