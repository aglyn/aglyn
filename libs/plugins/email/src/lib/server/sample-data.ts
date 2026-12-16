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

import { artifactCreateListKeys } from '@aglyn/aglyn/app-utils/artifact-list-keys'
import { emailSearchTokens } from '@aglyn/aglyn/app-utils/email-search'
import { nameSearchFields, nameSearchTokens } from '@aglyn/aglyn/app-utils/name-search'
import { CANVAS_ROOT_ELEMENT_ID } from '@aglyn/aglyn/foundation/constants/canvas'
import {
  SAMPLE_PEOPLE,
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
import { emailDesignDocuments } from '../model/email-design-document'

/**
 * The Emails surface's sample data (AGL-4285): two email designs on the
 * Templates tab and one audience list holding only the sample people, so
 * Templates and Audiences show what they hold on a new site.
 *
 * Inert by construction:
 *
 * - A design is a `kind: 'email'` screen, the pair the email draft writer
 *   makes (`emailDesignDocuments`). A design sends nothing on its own: only a
 *   campaign that names it does, and the marketing plugin refuses to send a
 *   sample campaign. It is never a page, so it is never routed on the site.
 * - The list is MANUAL, so no rule sweep ever adds a real person to it, and
 *   every member is a sample person at the sample domain with NO consent
 *   basis, so no consent-gated send could mail them. The platform mailer
 *   drops the sample domain besides, and a campaign leaves sample addresses
 *   out of its audience.
 *
 * Written directly, never through the resources API or the list import:
 * nothing counts, notifies or checks an address. The list is the workspace's
 * (lists are organization-wide), filed under the site that seeded it so the
 * site's removal takes it away.
 */

type Doc = Record<string, unknown>

/** The sample list's id, which the marketing plugin's sample campaign is aimed at. */
export const SAMPLE_EMAIL_LIST_ID = 'sample-list-customers'

const DESIGNS = [
  {
    id: 'sample-email-welcome',
    name: 'Welcome email (sample)',
    subject: 'Welcome! Here is what to expect',
    preheader: 'A quick hello and a thank-you for joining us.',
    lines: [
      'Hello {{contact.firstName}},',
      'Thanks for joining us. Every month we share news, offers and a few tips worth knowing.',
      'This is a sample design. Open it in the editor to make it yours.',
    ],
  },
  {
    id: 'sample-email-newsletter',
    name: 'Monthly newsletter (sample)',
    subject: 'This month: new arrivals and a spring event',
    preheader: 'What is new this month, in two minutes.',
    lines: [
      'Hello {{contact.firstName}},',
      'Here is what is new this month: fresh arrivals, a spring event and a thank-you to our regulars.',
      'This is a sample design. Open it in the editor to make it yours.',
    ],
  },
] as const

/** One design's canvas: an email section holding its lines. */
function designNodes(designId: string, lines: readonly string[]): Doc {
  const sectionId = `${designId}-section`
  const textIds = lines.map((_, index) => `${designId}-text-${index + 1}`)
  const nodes: Doc = {
    [CANVAS_ROOT_ELEMENT_ID]: { $id: CANVAS_ROOT_ELEMENT_ID, componentId: 'div', nodes: [sectionId] },
    [sectionId]: {
      $id: sectionId,
      componentId: 'emailSection',
      pluginId: 'email',
      parentId: CANVAS_ROOT_ELEMENT_ID,
      nodes: textIds,
    },
  }
  lines.forEach((children, index) => {
    nodes[textIds[index]] = {
      $id: textIds[index],
      componentId: 'emailText',
      pluginId: 'email',
      parentId: sectionId,
      props: { children, variant: 'body' },
    }
  })
  return nodes
}

/** Every sample document, by path. Pure, so a spec reads exactly what a seed writes. */
export function emailSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const docs: Array<{ path: string; data: Doc }> = []

  DESIGNS.forEach((design, index) => {
    const versionId = `${design.id}-v1`
    const createdAt = Timestamp.fromMillis(ago(10 - index * 4))
    const { screen, version } = emailDesignDocuments({
      screenId: design.id,
      versionId,
      displayName: design.name,
      nodes: designNodes(design.id, design.lines),
    })
    docs.push({
      path: `hosts/${site.hostId}/screens/${design.id}`,
      data: {
        ...screen,
        ...artifactCreateListKeys('screens', { displayName: design.name }),
        emailSubject: design.subject,
        emailPreheader: design.preheader,
        createdAt,
        createdBy: site.uid,
        updatedAt: createdAt,
      },
    })
    docs.push({
      path: `hosts/${site.hostId}/screens/${design.id}/versions/${versionId}`,
      data: { ...version, hostId: site.hostId, createdAt, createdBy: site.uid, updatedAt: createdAt },
    })
  })

  const listPath = `orgs/${site.orgId}/lists/${SAMPLE_EMAIL_LIST_ID}`
  docs.push({
    path: listPath,
    data: {
      ...nameSearchFields('Newsletter subscribers (sample)'),
      kind: 'manual',
      hostId: site.hostId,
      createdAt: Timestamp.fromMillis(ago(14)),
    },
  })
  Object.values(SAMPLE_PEOPLE).forEach((person, index) => {
    docs.push({
      path: `${listPath}/members/sample-member-${person.key}`,
      data: {
        email: person.email,
        name: person.name,
        // The members table's search keys, as `listMemberSearchTokens` writes them.
        searchTokens: [...new Set([...emailSearchTokens(person.email), ...nameSearchTokens(person.name)])],
        source: 'sample',
        via: 'manual',
        // No consent basis, on purpose: nothing consent-gated may mail a sample.
        addedAt: Timestamp.fromMillis(ago(14 - index * 2)),
        capturedByHostIds: [site.hostId],
      },
    })
  })
  return docs
}

/** The email plugin's provider behind core's `core.sample-data`. */
export function emailSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const designsOf = (hostId: string) =>
    firestore().collection('hosts').doc(hostId).collection('screens').where('kind', '==', 'email')
  const listsOf = (orgId: string, hostId: string) =>
    firestore().collection('orgs').doc(orgId).collection('lists').where('hostId', '==', hostId)
  return {
    label: 'Email templates and a list',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(emailSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      const db = firestore()
      const designs = await deleteSampleDocs(designsOf(scope.hostId), db)
      const lists = await deleteSampleDocs(listsOf(scope.orgId, scope.hostId), db)
      return designs + lists
    },
    async count(scope) {
      const [designs, lists] = await Promise.all([
        countSampleDocs(designsOf(scope.hostId)),
        countSampleDocs(listsOf(scope.orgId, scope.hostId)),
      ])
      return designs + lists
    },
  }
}
