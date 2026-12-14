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
  CRM_COLLECTIONS,
  type CrmDealStage,
  DEFAULT_DEAL_STAGES,
  crmListFields,
  crmNewRecordListFields,
  dealContactRoleFields,
  dealStageMoveFields,
  isPipelineArchived,
} from '@aglyn/aglyn/app-utils/crm'
import { displayNameSearchFields, nameSearchFields } from '@aglyn/aglyn/app-utils/name-search'
import { CAPTURED_BY_HOST_FIELD } from '@aglyn/aglyn/app-utils/marketing-consent'
import { ORG_SCOPE_TOKEN, hostScopeToken } from '@aglyn/aglyn/app-utils/scope-tokens'
import {
  SAMPLE_DATA_NOTE,
  SAMPLE_PEOPLE,
  SAMPLE_RECORD_FIELD,
  type PluginSampleDataProvider,
  type SampleDataScope,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'

/**
 * The CRM's sample data (AGL-4285): the sample people as contacts, the
 * companies they work at, two of them as leads, a pipeline with three deals
 * at different stages, two open tasks and a logged call and note, so every
 * CRM section shows what it does on a new site.
 *
 * Written directly, never through capture, the add-contact route or the REST
 * creates: nothing schedules an address check, raises an automation event,
 * runs an assignment rule, enrolls anybody in a list or counts against the
 * records band (the band leaves samples out). The tasks carry no reminder,
 * and the reminder runner, the daily digest, the deal and task events and
 * the figures skip a sample besides.
 *
 * The ids are the workspace's, one per record, so a second site seeded in the
 * same workspace adds no duplicate; each is removed with the site that wrote
 * it. The pipeline is written only when the workspace has none; otherwise
 * the deals go in the pipeline the site already uses, and the pipeline is
 * never a sample of the site's.
 */

type Doc = Record<string, unknown>
type PersonKey = keyof typeof SAMPLE_PEOPLE

/** The pipeline the sample deals are written in. */
export interface SamplePipeline {
  id: string
  stages: readonly CrmDealStage[]
  /** Whether the seed writes it: the workspace has no pipeline of its own. */
  create: boolean
}

/** The sample pipeline's id, written only in a workspace that has none. */
export const SAMPLE_PIPELINE_ID = 'sample-pipeline'

const contactId = (key: PersonKey) => `sample-contact-${key}`
const companyId = (key: PersonKey) => `sample-company-${key}`
const dealId = (key: PersonKey) => `sample-deal-${key}`

const STAGES: Record<PersonKey, { stage: string; source: string; note: string }> = {
  jordan: { stage: 'customer', source: 'Online purchase', note: 'Repeat buyer, prefers email.' },
  priya: { stage: 'opportunity', source: 'Website form', note: 'Asked for a quote for a spring event.' },
  marcus: { stage: 'lead', source: 'Website form', note: 'Downloaded the guide; follow up next week.' },
  elena: { stage: 'customer', source: 'In store', note: 'Bought at the register.' },
}

/** The companies: the three sample people who buy for a business. */
const COMPANIES: Partial<Record<PersonKey, { industry: string; domain: string; employees: number }>> = {
  jordan: { industry: 'Design', domain: 'lee-design.sample.example.com', employees: 6 },
  priya: { industry: 'Events', domain: 'northside-events.sample.example.com', employees: 18 },
  marcus: { industry: 'Construction', domain: 'brown-builders.sample.example.com', employees: 40 },
}

/** The two people still worked as leads. */
const LEADS: Partial<Record<PersonKey, { status: 'new' | 'working'; source: string; note: string }>> = {
  marcus: { status: 'new', source: 'Website form', note: 'Asked about a website for a new build.' },
  priya: { status: 'working', source: 'Referral', note: 'Referred by a past client; call booked.' },
}

/** Which deal sits where, read off the pipeline's stages. */
type DealPlace = 'late' | 'early' | 'won'

const DEALS: Partial<Record<PersonKey, { title: string; amountCents: number; place: DealPlace; closeInDays: number }>> = {
  priya: { title: 'Sample: Spring event package', amountCents: 240_000, place: 'late', closeInDays: 10 },
  marcus: { title: 'Sample: New build website', amountCents: 350_000, place: 'early', closeInDays: 30 },
  jordan: { title: 'Sample: Studio refresh', amountCents: 120_000, place: 'won', closeInDays: -5 },
}

/** The open tasks, each due ahead, with no reminder. */
const TASKS: Partial<Record<PersonKey, { title: string; kind: 'call' | 'email'; dueInDays: number; priority: 'high' | 'normal' }>> = {
  priya: { title: 'Sample: Send Priya the spring event quote', kind: 'email', dueInDays: 1, priority: 'high' },
  marcus: { title: 'Sample: Call Marcus about the new build', kind: 'call', dueInDays: 3, priority: 'normal' },
}

/** The stage a deal at `place` sits in: a late open stage, the first open stage, or the won stage. */
export function sampleDealStage(stages: readonly CrmDealStage[], place: DealPlace): CrmDealStage | null {
  const open = stages.filter((stage) => stage.kind === 'open').sort((a, b) => a.order - b.order)
  if (place === 'won') return stages.find((stage) => stage.kind === 'won') ?? open[0] ?? null
  if (place === 'early') return open[Math.min(1, open.length - 1)] ?? null
  return open[Math.max(0, open.length - 2)] ?? null
}

/** The pipeline a workspace with none is given: the default stages, under a sample id. */
export function samplePipelineOf(): SamplePipeline {
  return { id: SAMPLE_PIPELINE_ID, stages: DEFAULT_DEAL_STAGES.map((stage) => ({ ...stage })), create: true }
}

/**
 * Every sample record, by path. Pure, so a spec reads exactly what a seed
 * writes. `pipeline` is the one the deals go in (the sample pipeline when
 * omitted), or `null` for a site that can see none of the workspace's, which
 * gets no deals.
 */
export function crmSampleDocs(
  site: SampleDataSite,
  pipeline: SamplePipeline | null = samplePipelineOf(),
): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const org = `orgs/${site.orgId}`
  const visibleTo = [ORG_SCOPE_TOKEN]
  const stamp = (createdMs: number) => ({
    hostId: site.hostId,
    visibleTo,
    createdAt: Timestamp.fromMillis(createdMs),
    updatedAt: Timestamp.fromMillis(nowMs),
  })
  const docs: Array<{ path: string; data: Doc }> = []
  const people = Object.values(SAMPLE_PEOPLE)

  // The deals, placed first so the contacts and companies can name their next task.
  const deals = new Map<PersonKey, { stage: CrmDealStage; plan: NonNullable<(typeof DEALS)[PersonKey]> }>()
  if (pipeline) {
    for (const [key, plan] of Object.entries(DEALS) as Array<[PersonKey, NonNullable<(typeof DEALS)[PersonKey]>]>) {
      const stage = sampleDealStage(pipeline.stages, plan.place)
      if (stage) deals.set(key, { stage, plan })
    }
  }
  const taskDue = (key: PersonKey): number | null => {
    const task = TASKS[key]
    return task ? ago(-task.dueInDays, 15) : null
  }

  // The contacts.
  people.forEach((person, index) => {
    const key = person.key as PersonKey
    const plan = STAGES[key]
    const created = ago(14 - index * 3)
    const facet = {
      name: person.name,
      sources: { manual: true },
      interactions: [],
      tags: ['sample'],
      notes: `${SAMPLE_DATA_NOTE} ${plan.note}`,
      phone: person.phone,
      jobTitle: person.jobTitle,
      companyName: person.company,
      ...(COMPANIES[key] ? { companyId: companyId(key) } : {}),
      leadSource: plan.source,
      lifecycleStage: plan.stage,
      address: { line1: '100 Sample St', city: person.city, state: person.state, postalCode: person.postalCode, country: 'US' },
    }
    const data: Doc = {
      ...stamp(created),
      capturedByHostIds: [site.hostId],
      email: person.email,
      name: person.name,
      ...displayNameSearchFields(person.name),
      // Never checked, never mailed: the address is at the sample domain.
      emailStatus: 'none',
      nextTaskAtMs: taskDue(key),
      facets: { [site.hostId]: facet },
      interactions: [],
    }
    Object.assign(data, crmListFields('contacts', data))
    docs.push({ path: `${org}/contacts/${contactId(key)}`, data })
  })

  // The companies.
  for (const person of people) {
    const key = person.key as PersonKey
    const company = COMPANIES[key]
    if (!company) continue
    const name = `Sample: ${person.company}`
    const record: Doc = {
      ...stamp(ago(20)),
      name,
      ...nameSearchFields(name),
      domain: company.domain,
      phone: person.phone,
      industry: company.industry,
      numberOfEmployees: company.employees,
      address: { line1: '100 Sample St', city: person.city, state: person.state, postalCode: person.postalCode, country: 'US' },
      notes: SAMPLE_DATA_NOTE,
      tags: ['sample'],
      ownerUid: site.uid,
      createdByUid: site.uid,
      contactsCount: 1,
      nextTaskAtMs: taskDue(key),
    }
    docs.push({ path: `${org}/${CRM_COLLECTIONS.companies}/${companyId(key)}`, data: { ...record, ...crmNewRecordListFields('companies', record) } })
  }

  // The leads, on the site that captured them.
  for (const person of people) {
    const key = person.key as PersonKey
    const lead = LEADS[key]
    if (!lead) continue
    const firstSeen = ago(key === 'marcus' ? 2 : 6)
    const record: Doc = {
      email: person.email,
      name: person.name,
      firstName: person.firstName,
      lastName: person.lastName,
      company: person.company,
      jobTitle: person.jobTitle,
      phone: person.phone,
      leadSource: lead.source,
      status: lead.status,
      notes: `${SAMPLE_DATA_NOTE} ${lead.note}`,
      tags: ['sample'],
      sources: ['manual'],
      submissionCount: 1,
      firstSeenAtMs: firstSeen,
      lastSeenAtMs: firstSeen,
      visibleTo,
      [CAPTURED_BY_HOST_FIELD]: [site.hostId],
      emailStatus: 'none',
      createdAt: Timestamp.fromMillis(firstSeen),
      updatedAt: Timestamp.fromMillis(nowMs),
    }
    docs.push({ path: `${org}/leads/sample-lead-${key}`, data: { ...record, ...crmListFields('leads', record) } })
  }

  if (!pipeline) return docs

  // The pipeline, only where the workspace had none.
  if (pipeline.create) {
    docs.push({
      path: `${org}/${CRM_COLLECTIONS.pipelines}/${pipeline.id}`,
      data: {
        ...stamp(ago(21)),
        name: 'Sample: Sales',
        stages: pipeline.stages.map((stage) => ({ ...stage })),
        isDefault: true,
        archivedAt: null,
        createdByUid: site.uid,
      },
    })
  }

  // The deals.
  for (const [key, { stage, plan }] of deals) {
    const changed = ago(Math.max(1, Math.abs(plan.closeInDays)))
    const record: Doc = {
      ...stamp(ago(18)),
      title: plan.title,
      titleLower: plan.title.toLowerCase(),
      pipelineId: pipeline.id,
      stageId: stage.id,
      status: stage.kind,
      stageChangedAtMs: changed,
      closedAtMs: stage.kind === 'open' ? null : changed,
      ...dealStageMoveFields(stage),
      amountCents: plan.amountCents,
      currency: 'usd',
      expectedCloseAtMs: ago(-plan.closeInDays),
      ...dealContactRoleFields([{ contactId: contactId(key), primary: true }]),
      companyId: companyId(key),
      leadSource: STAGES[key].source,
      notes: SAMPLE_DATA_NOTE,
      ownerUid: site.uid,
      createdByUid: site.uid,
      nextTaskAtMs: stage.kind === 'open' ? taskDue(key) : null,
    }
    docs.push({ path: `${org}/${CRM_COLLECTIONS.deals}/${dealId(key)}`, data: { ...record, ...crmNewRecordListFields('deals', record) } })
  }

  // The tasks: open, assigned to the site's creator, and never reminded.
  for (const [key, task] of Object.entries(TASKS) as Array<[PersonKey, NonNullable<(typeof TASKS)[PersonKey]>]>) {
    const record: Doc = {
      ...stamp(ago(2)),
      title: task.title,
      notes: SAMPLE_DATA_NOTE,
      kind: task.kind,
      priority: task.priority,
      status: 'open',
      dueAtMs: taskDue(key),
      // No reminder, decided: the hourly runner reads only a due one.
      remindAtMs: null,
      assigneeUid: site.uid,
      createdByUid: site.uid,
      contactId: contactId(key),
      companyId: companyId(key),
      ...(deals.has(key) ? { dealId: dealId(key) } : {}),
    }
    docs.push({ path: `${org}/${CRM_COLLECTIONS.tasks}/sample-task-${key}`, data: { ...record, ...crmListFields('crmTasks', record) } })
  }

  // The activities: a call logged on the open deal, and a note on the won one.
  const activities: Array<{ id: string; key: PersonKey; data: Doc }> = [
    {
      id: 'sample-activity-priya-call',
      key: 'priya',
      data: {
        kind: 'call',
        body: 'Sample: Talked through the spring event. She wants the quote by Friday.',
        outcome: 'Connected',
        durationMinutes: 15,
        atMs: ago(3, 17),
      },
    },
    {
      id: 'sample-activity-jordan-note',
      key: 'jordan',
      data: { kind: 'note', body: 'Sample: Paid in full. Asked to hear about next season.', atMs: ago(5, 18) },
    },
  ]
  for (const { id, key, data } of activities) {
    docs.push({
      path: `${org}/${CRM_COLLECTIONS.activities}/${id}`,
      data: {
        ...stamp(Number(data['atMs'])),
        ...data,
        byUid: site.uid,
        contactId: contactId(key),
        companyId: companyId(key),
        ...(deals.has(key) ? { dealId: dealId(key) } : {}),
      },
    })
  }
  return docs
}

/** The CRM's provider behind core's `core.sample-data`. */
export function crmSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const orgOf = (orgId: string) => firestore().collection('orgs').doc(orgId)
  /** Every collection a sample lives in, narrowed to the site that wrote it. */
  const queries = (scope: SampleDataScope): FirebaseFirestore.Query[] => {
    const org = orgOf(scope.orgId)
    return [
      // Deals first, so the pipeline's removal below sees what is left in it.
      org.collection(CRM_COLLECTIONS.deals).where('hostId', '==', scope.hostId),
      org.collection(CRM_COLLECTIONS.tasks).where('hostId', '==', scope.hostId),
      org.collection(CRM_COLLECTIONS.activities).where('hostId', '==', scope.hostId),
      org.collection(CRM_COLLECTIONS.companies).where('hostId', '==', scope.hostId),
      org.collection('leads').where(CAPTURED_BY_HOST_FIELD, 'array-contains', scope.hostId),
      org.collection('contacts').where('hostId', '==', scope.hostId),
    ]
  }
  const pipelinesOf = (scope: SampleDataScope) =>
    orgOf(scope.orgId).collection(CRM_COLLECTIONS.pipelines).where('hostId', '==', scope.hostId)

  /** The pipeline the site's board opens on, or a new sample one for a workspace with none. */
  const pipelineFor = async (site: SampleDataSite): Promise<SamplePipeline | null> => {
    const pipelines = orgOf(site.orgId).collection(CRM_COLLECTIONS.pipelines)
    const visible = await pipelines
      .where('visibleTo', 'array-contains-any', [ORG_SCOPE_TOKEN, hostScopeToken(site.hostId)])
      .limit(50)
      .get()
    const candidates = visible.docs
      .filter((doc) => !isPipelineArchived(doc.data()) && Array.isArray(doc.get('stages')))
      .sort((a, b) => a.id.localeCompare(b.id))
    const chosen = candidates.find((doc) => doc.get('isDefault') === true) ?? candidates[0]
    if (chosen) return { id: chosen.id, stages: chosen.get('stages') as CrmDealStage[], create: false }
    // Pipelines the site cannot see: a second default beside them would show on their sites.
    if (!(await pipelines.limit(1).get()).empty) return null
    return samplePipelineOf()
  }

  /**
   * The sample pipeline goes with the samples, unless a real deal was made
   * in it since: then it is the owner's, and keeps everything but the marker.
   */
  const removePipelines = async (scope: SampleDataScope): Promise<number> => {
    const snapshot = await pipelinesOf(scope).where(SAMPLE_RECORD_FIELD, '==', true).get()
    let removed = 0
    for (const doc of snapshot.docs) {
      const inUse = await orgOf(scope.orgId)
        .collection(CRM_COLLECTIONS.deals)
        .where('pipelineId', '==', doc.id)
        .limit(1)
        .get()
      if (inUse.empty) {
        await doc.ref.delete()
        removed += 1
      } else {
        await doc.ref.update({ [SAMPLE_RECORD_FIELD]: firebaseAdmin.firestore.FieldValue.delete() })
      }
    }
    return removed
  }

  return {
    label: 'Contacts, companies, leads, deals and tasks',
    async seed(site) {
      const db = firestore()
      const pipeline = await pipelineFor(site)
      return writeSampleDocs(crmSampleDocs(site, pipeline).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      let removed = 0
      for (const query of queries(scope)) removed += await deleteSampleDocs(query, firestore())
      return removed + (await removePipelines(scope))
    },
    async count(scope) {
      const counts = await Promise.all([...queries(scope), pipelinesOf(scope)].map((query) => countSampleDocs(query)))
      return counts.reduce((sum, count) => sum + count, 0)
    },
  }
}
