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

import { messageSearchFields } from '@aglyn/aglyn/app-utils/message-search'
import { newFormListFields } from '@aglyn/aglyn/app-utils/forms'
import { CANVAS_ROOT_ELEMENT_ID } from '@aglyn/aglyn/foundation/constants/canvas'
import { encodeStoredNodes, formFieldDeclsFromNodes, type NodeId } from '@aglyn/aglyn/server'
import {
  SAMPLE_DATA_NOTE,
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
import { BUNDLE_ID } from '../constants/bundle-common'
import {
  LEGACY_FORM_FIELD_COMPONENT_ID,
  migrateFormFieldNodes,
  type StoredFormNode,
} from '../model/form-field-elements'

/**
 * The Forms and Inbox sample data (AGL-4285): a draft contact form and three
 * messages from it, one read and two new, so Forms shows a form and the Inbox
 * shows what arrives from a site.
 *
 * Written directly, never through the submit route: nothing counts against
 * the submissions meter, notifies the site's managers, raises
 * `formSubmission` for a workflow or captures a contact.
 *
 * The form is a draft: it has a design and no published version
 * (`versionId`), so no page draws it, it never shows on the live site, and
 * the submit and upload routes refuse a sample form that was never
 * published. Publishing it from its page makes it the owner's (the marker
 * comes off). The messages name it by `formId`, so its own Submissions list
 * has them too.
 */

type Doc = Record<string, unknown>

/** The sample contact form. */
export const SAMPLE_FORM_ID = 'sample-form-contact'
const SAMPLE_FORM_NAME = 'Contact us (sample)'
/** The form node's id in the sample form's design. */
const FORM_NODE_ID = 'formRoot'

/** The sample form's design: a form node holding name, email, phone and message. */
function sampleFormNodes(): Record<string, StoredFormNode> {
  const fields = [
    { fieldName: 'name', label: 'Name', required: true },
    { fieldName: 'email', label: 'Email', fieldType: 'email', required: true },
    { fieldName: 'phone', label: 'Phone', fieldType: 'tel' },
    { fieldName: 'message', label: 'Message', fieldType: 'textarea', required: true },
  ]
  const nodes: Record<string, StoredFormNode> = {
    [CANVAS_ROOT_ELEMENT_ID]: { $id: CANVAS_ROOT_ELEMENT_ID, componentId: 'div', nodes: [FORM_NODE_ID] },
    [FORM_NODE_ID]: {
      $id: FORM_NODE_ID,
      componentId: 'form',
      pluginId: BUNDLE_ID,
      parentId: CANVAS_ROOT_ELEMENT_ID,
      props: { formId: SAMPLE_FORM_ID, formName: SAMPLE_FORM_NAME },
      nodes: fields.map((field) => `field-${field.fieldName}`),
    },
  }
  for (const props of fields) {
    const id = `field-${props.fieldName}`
    nodes[id] = { $id: id, componentId: LEGACY_FORM_FIELD_COMPONENT_ID, pluginId: BUNDLE_ID, parentId: FORM_NODE_ID, props }
  }
  // Built as the all-in-one fields and rebuilt as MUI's separate form
  // elements, the way every preset and the backfill build a field.
  return migrateFormFieldNodes(nodes)?.nodes ?? nodes
}

const MESSAGES = [
  {
    id: 'sample-message-1',
    who: SAMPLE_PEOPLE.priya,
    daysAgo: 3,
    read: true,
    subject: 'Quote for a spring event',
    message: 'Hi! We are planning an event for about 80 people in April. Could you send pricing and availability?',
  },
  {
    id: 'sample-message-2',
    who: SAMPLE_PEOPLE.marcus,
    daysAgo: 1,
    read: false,
    subject: 'Question about hours',
    message: 'Are you open on Saturdays? I would like to stop by with a couple of questions.',
  },
  {
    id: 'sample-message-3',
    who: SAMPLE_PEOPLE.elena,
    daysAgo: 0,
    read: false,
    subject: 'Thank you!',
    message: 'Just wanted to say thanks for the great service last week. We will be back soon.',
  },
] as const

/** Every sample message, by path. Pure, so a spec reads exactly what a seed writes. */
export function formsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago, nowMs } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const nodes = sampleFormNodes()
  const created = ago(MESSAGES[0].daysAgo + 2, 14)
  const form = {
    path: `hosts/${site.hostId}/forms/${SAMPLE_FORM_ID}`,
    data: {
      displayName: SAMPLE_FORM_NAME,
      slug: 'sample-contact-us',
      description: SAMPLE_DATA_NOTE,
      fields: formFieldDeclsFromNodes(nodes as never, FORM_NODE_ID as NodeId),
      rootId: CANVAS_ROOT_ELEMENT_ID,
      // Compressed at rest, as every form's design is (AGL-1151).
      nodes: Buffer.from(encodeStoredNodes(nodes) as Uint8Array),
      // No `versionId`: a draft, never published, so nothing draws it.
      ...newFormListFields({ id: SAMPLE_FORM_ID, displayName: SAMPLE_FORM_NAME, slug: 'sample-contact-us' }),
      // What its list shows: the three sample messages below.
      stats: { submissions: MESSAGES.length, leads: null, lastSubmissionAtMs: ago(MESSAGES[MESSAGES.length - 1].daysAgo, 15) },
      createdAt: Timestamp.fromMillis(created),
      updatedAt: Timestamp.fromMillis(nowMs),
      createdBy: site.uid,
    },
  }
  const messages = MESSAGES.map((entry) => {
    const fields = {
      name: entry.who.name,
      email: entry.who.email,
      phone: entry.who.phone,
      subject: entry.subject,
      message: `${entry.message}\n\n(${SAMPLE_DATA_NOTE})`,
    }
    return {
      path: `hosts/${site.hostId}/formSubmissions/${entry.id}`,
      data: {
        orgId: site.orgId,
        hostId: site.hostId,
        formId: SAMPLE_FORM_ID,
        formName: SAMPLE_FORM_NAME,
        path: '/contact',
        fields,
        ...messageSearchFields(fields),
        read: entry.read,
        createdAt: Timestamp.fromMillis(ago(entry.daysAgo, 15)),
      },
    }
  })
  // The form first: a message never names a form that is not there yet.
  return [form, ...messages]
}

/** The Inbox's provider behind core's `core.sample-data`. */
export function formsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const collections = (hostId: string) => {
    const host = firestore().collection('hosts').doc(hostId)
    return [host.collection('formSubmissions'), host.collection('forms')]
  }
  return {
    label: 'A form and Inbox messages',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(formsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      const [submissions, forms] = collections(scope.hostId)
      // A sample form published since the seed is live on a page: it became
      // the owner's, so it keeps its place and only loses the marker. Every
      // other sample goes.
      const published = (await forms.where('sample', '==', true).get()).docs.filter((doc) =>
        Boolean(doc.get('versionId')),
      )
      for (const doc of published) await doc.ref.update({ sample: firebaseAdmin.firestore.FieldValue.delete() })
      let removed = await deleteSampleDocs(submissions, firestore())
      removed += await deleteSampleDocs(forms, firestore())
      return removed
    },
    async count(scope) {
      let count = 0
      for (const collection of collections(scope.hostId)) count += await countSampleDocs(collection)
      return count
    },
  }
}
