/**
 * @jest-environment node
 *
 * Must stay the FIRST block comment in the file — Jest reads the pragma only
 * from there, and behind the license header the suite would run on jsdom.
 *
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

/**
 * WHAT A FLOW DOES, on both sides of the wait.
 *
 * The scheduling contract is held next door in `flow-enrollments.spec.ts`.
 * This is the executor: that a wait actually STOPS the run, that the steps
 * after it run later against the list the person entered with, that turning a
 * flow off stops it for the people already inside, and that a message a step
 * sends passes every gate a campaign passes.
 */

const HOST_ID = 'site-1'
const NOW = 1_700_000_000_000

let mockActivity: Record<string, any>[] = []
let mockActions: Record<string, Record<string, any>> = {}
let mockCounters: Record<string, any> = {}
let mockOrg: Record<string, any> | null = { plan: 'pro' }
/** The `flowEnrollments` store, shared by the executor and the assertions. */
let enrollments: Record<string, Record<string, any>> = {}
/** Every message the run handed to the sender. */
let sent: Record<string, any>[] = []
/** What `sendEmail` answers, swapped per case. */
let sendResult: Record<string, any> = { sent: true }
/** What the consent + topic gate answers, swapped per case. */
let flowGateRefusal: string | null = null
/** Every question the consent + topic gate was asked. */
let flowGateCalls: Record<string, any>[] = []

/** Addresses a transactional reply's suppression check refuses (AGL-3458). */
let mockUnsendable: string[] | null = null
/**
 * When set, the message goes through the REAL send seam to a stubbed
 * provider, so a case can read what would have left: its headers, its text
 * and its HTML.
 */
let mockWire = false

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  FieldValue: {
    increment: (by: number) => ({ __increment: by }),
    serverTimestamp: () => 'server-timestamp',
    arrayUnion: (...values: unknown[]) => ({ __arrayUnion: values }),
    delete: () => ({ __delete: true }),
  },
}))

const enrollmentRef = (id: string): any => ({
  path: `hosts/${HOST_ID}/flowEnrollments/${id}`,
  id,
  get: async () => ({
    exists: enrollments[id] !== undefined,
    data: () => enrollments[id],
    get: (field: string) => enrollments[id]?.[field],
  }),
  set: async (patch: Record<string, any>, options?: { merge?: boolean }) => {
    const next = options?.merge
      ? { ...(enrollments[id] ?? {}), ...patch }
      : patch
    if ((next as any).resumes?.__increment !== undefined) {
      next.resumes =
        Number(enrollments[id]?.['resumes'] ?? 0) +
        (next as any).resumes.__increment
    }
    enrollments[id] = next
  },
  update: async (patch: Record<string, any>) => {
    enrollments[id] = { ...(enrollments[id] ?? {}), ...patch }
  },
  delete: async () => {
    delete enrollments[id]
  },
})

const collectionHandle = (path: string): any => ({
  doc: (id: string) => {
    if (path.endsWith('flowEnrollments')) return enrollmentRef(id)
    return {
      id,
      get: async () => ({
        exists: path.endsWith('actions')
          ? mockActions[id] !== undefined
          : Boolean(mockCounters[`${path}/${id}`]),
        data: () =>
          path.endsWith('actions')
            ? mockActions[id]
            : mockCounters[`${path}/${id}`],
        get: (field: string) =>
          field
            .split('.')
            .reduce<any>(
              (value, key) => value?.[key],
              path.endsWith('actions')
                ? mockActions[id]
                : mockCounters[`${path}/${id}`],
            ),
      }),
      set: async (patch: Record<string, any>) => {
        mockCounters[`${path}/${id}`] = {
          ...(mockCounters[`${path}/${id}`] ?? {}),
          ...patch,
        }
      },
      collection: (name: string) => collectionHandle(`${path}/${id}/${name}`),
    }
  },
  where: () => collectionHandle(path),
  orderBy: () => collectionHandle(path),
  limit: () => collectionHandle(path),
  get: async () => {
    if (path.endsWith('actions')) {
      const docs = Object.entries(mockActions).map(([id, data]) => ({
        id,
        exists: true,
        data: () => data,
        get: (field: string) =>
          field.split('.').reduce<any>((value, key) => value?.[key], data),
      }))
      return { docs, empty: docs.length === 0, size: docs.length }
    }
    return { docs: [], empty: true, size: 0 }
  },
  add: async (data: Record<string, any>) => {
    if (path.endsWith('activity')) mockActivity.push(data)
    return { id: 'new' }
  },
})

const firestore: any = {
  collection: (name: string) => collectionHandle(name),
  // The run meter's one write: the site's counter and the workspace's.
  batch: () => {
    const writes: Array<() => Promise<void>> = []
    return {
      set: (ref: any, data: any, options?: { merge?: boolean }) => {
        writes.push(() => ref.set(data, options))
      },
      commit: async () => {
        for (const write of writes) await write()
      },
    }
  },
  runTransaction: async (body: (transaction: any) => Promise<any>) =>
    await body({
      get: async (ref: any) => await ref.get(),
      getAll: async (...refs: any[]) =>
        await Promise.all(refs.map((ref) => ref.get())),
      set: async (ref: any, data: any) => {
        await ref.set(data)
      },
      update: async (ref: any, patch: any) => {
        await ref.update(patch)
      },
    }),
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  /*
   * The site's own sending identity, which every tenant send now resolves.
   *
   * A VERIFIED one, because these specs are about the mail their subject
   * sends rather than about the identity boundary — a refusing stub would
   * turn each of them into an assertion that no mail was sent, which is not
   * what any of them was written to check. The boundary itself is proved in
   * `platform-sending-domain.spec.ts`, `host-sending-domain.spec.ts` and
   * `email-audience-coverage.spec.ts`.
   *
   * The domain is the SITE's, never `aglyn.com`, so an assertion on a From:
   * address in this file cannot accidentally pass against a platform
   * fallback.
   */
  hostSendingIdentity: async () => ({
    from: 'hello@site.mail.aglyn.app',
    source: 'custom',
    domain: 'site.mail.aglyn.app',
    summary: 'Sending as hello@site.mail.aglyn.app.',
    refusal: null,
  }),
  // The literal three call sites compare against — the unsubscribe writes
  // it, the resubscribe link refuses to reverse anything else, and the
  // preference page reads it. A mock that omitted it would write `undefined`
  // and every one of those comparisons would silently stop matching.
  UNSUBSCRIBE_SUPPRESSION_REASON: 'unsubscribe',
  __esModule: true,
  firebaseAdmin: {
    app: () => ({ firestore: () => firestore }),
    firestore: {
      FieldValue: { increment: (by: number) => ({ __increment: by }) },
    },
  },
  getOrgForHost: async () =>
    mockOrg ? { orgId: 'org-1', org: mockOrg } : null,
  // A transactional reply's suppression check (AGL-3458): every address is
  // sendable unless a case says otherwise.
  filterSendableForHost: async (_hostId: string, emails: string[]) =>
    mockUnsendable ? emails.filter((email) => !mockUnsendable.includes(email)) : emails,
  hostDisplayName: (host: Record<string, unknown> | undefined, hostId: string) =>
    String(host?.['displayName'] ?? '') || hostId,
  // The consent + topic gate is instrumented rather than stubbed to a
  // constant: "was it asked, and with what" is itself an assertion here.
  flowEmailRefusal: async (options: Record<string, any>) => {
    flowGateCalls.push(options)
    return flowGateRefusal
  },
  dataStorageRefusal: async () => null,
  enrollListMember: async () => ({ enrolled: true, created: true }),
  meterHostEmail: async () => undefined,
  notifyHostManagers: async () => undefined,
  orgDataCollectionForHost: async () => collectionHandle('orgs/org-1/datasets'),
  orgDataQueryForHost: async () => collectionHandle('orgs/org-1/contacts'),
  resolveOrgIdForHost: async () => 'org-1',
}))

jest.mock('@aglyn/shared-util-email', () => {
  // The REAL refusal classifiers. `isDeferrableSendResult` is the one place
  // "worth coming back for" is decided, and stubbing it would make the
  // deferral tests below assert the stub.
  const actual = jest.requireActual('@aglyn/shared-util-email')
  return {
    __esModule: true,
    ...actual,
    isEmailConfigured: () => true,
    sendEmail: async (message: Record<string, any>) => {
      sent.push(message)
      return mockWire ? actual.sendEmail(message) : sendResult
    },
  }
})

import { DEFAULT_SUBSCRIPTION_TOPIC_ID } from '@aglyn/aglyn/app-utils/subscription-topics'
import { enrollInFlow, type FlowEnrollment } from './flow-enrollments'
import { resumeFlowEnrollment, runEventActions } from './run-event-actions'
import { resetPluginServicesForTests } from '@aglyn/aglyn/plugin-manager/plugin-services'
import { standInPersonRecords } from '../testing/stand-in-person-records'

const WELCOME_STEPS = [
  { type: 'sendEmail', subject: 'Thanks', body: 'Welcome aboard' },
  { type: 'wait', delayMinutes: 60 * 24 * 3 },
  { type: 'sendEmail', subject: 'Day three', body: 'How is it going?' },
]

function seedAction(steps: unknown[], overrides: Record<string, any> = {}) {
  mockActions = {
    'action-1': {
      name: 'Welcome series',
      enabled: true,
      trigger: { event: 'formSubmission' },
      steps,
      ...overrides,
    },
  }
}

/** The single enrollment the run produced, with its id. */
function onlyEnrollment(): [string, FlowEnrollment] {
  const entries = Object.entries(enrollments)
  expect(entries).toHaveLength(1)
  return entries[0] as [string, FlowEnrollment]
}

beforeEach(() => {
  mockActivity = []
  mockActions = {}
  mockCounters = {}
  mockOrg = { plan: 'pro' }
  enrollments = {}
  sent = []
  sendResult = { sent: true }
  flowGateRefusal = null
  flowGateCalls = []
})

describe('the fixture reaches the code under test', () => {
  it('runs an ordinary action with no wait, start to finish', async () => {
    // The control. Without it every "nothing after the wait ran" assertion
    // below would pass for a fixture that ran nothing at all.
    seedAction([
      { type: 'sendEmail', subject: 'One', body: 'a' },
      { type: 'sendEmail', subject: 'Two', body: 'b' },
    ])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent.map((message) => message.subject)).toEqual(['One', 'Two'])
    expect(enrollments).toEqual({})
  })
})

describe('a sample automation (AGL-4285)', () => {
  it('never runs on its event, even switched on, and enrolls nobody', async () => {
    seedAction(WELCOME_STEPS, { enabled: true, sample: true })

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent).toEqual([])
    expect(enrollments).toEqual({})
    expect(mockActivity).toEqual([])
  })
})

describe('a wait stops the run where it stands', () => {
  it('sends the first email, enrolls, and sends nothing else', async () => {
    seedAction(WELCOME_STEPS)

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent.map((message) => message.subject)).toEqual(['Thanks'])
    const [, enrollment] = onlyEnrollment()
    expect(enrollment.status).toBe('waiting')
    expect(enrollment.nextStepIndex).toBe(2)
    expect(enrollment.email).toBe('a@b.co')
  })

  it('records the run as waiting rather than finished', async () => {
    seedAction(WELCOME_STEPS)

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(mockActivity[0].action).toContain('waiting')
    expect(mockActivity[0].result).toBe('succeeded')
  })

  it('refuses to wait when the trigger names no person, and says so', async () => {
    seedAction([{ type: 'wait', delayMinutes: 60 }])

    await runEventActions(HOST_ID, 'formSubmission', { name: 'anonymous' })

    expect(enrollments).toEqual({})
    expect(mockActivity[0].result).toBe('failed')
    expect(mockActivity[0].action).toContain('needs the person')
  })

  it('does not enroll the same person twice concurrently', async () => {
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(Object.keys(enrollments)).toHaveLength(1)
    expect(mockActivity[1].action).toContain('already waiting')
  })
})

describe('the rest of the flow runs when the wait ends', () => {
  it('sends the step after the wait and clears the enrollment', async () => {
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(sent.map((message) => message.subject)).toEqual(['Day three'])
    expect(enrollments[id]).toBeUndefined()
  })

  it('counts the resume on the run meter', async () => {
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    const month = new Date(NOW).toISOString().slice(0, 7)
    expect(mockCounters[`hosts/${HOST_ID}/counters/actionRuns`][month]).toEqual(
      { __increment: 1 },
    )
    // The workspace's counter too (AGL-3472): a resume spends the band it
    // is never refused by.
    expect(mockCounters['orgs/org-1/counters/actionRuns'][month]).toEqual({
      __increment: 1,
    })
  })

  it('waits again at a second wait step', async () => {
    // Three-step sequences are the whole point of the feature; a design that
    // could only wait once would unlock a reminder, not a series.
    seedAction([
      { type: 'wait', delayMinutes: 60 },
      { type: 'sendEmail', subject: 'Day one', body: 'a' },
      { type: 'wait', delayMinutes: 60 * 24 * 7 },
      { type: 'sendEmail', subject: 'Week one', body: 'b' },
    ])
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id] = onlyEnrollment()

    await resumeFlowEnrollment(
      enrollments[id] as FlowEnrollment,
      enrollmentRef(id),
      { nowMs: NOW },
    )

    expect(sent.map((message) => message.subject)).toEqual(['Day one'])
    expect(enrollments[id].status).toBe('waiting')
    expect(enrollments[id].nextStepIndex).toBe(3)
  })
})

describe('a flow edited while somebody is waiting inside it', () => {
  it('finishes the flow that person entered, not the edited one', async () => {
    /*
     * THE DECISION, and the reason it is this one. `nextStepIndex` is a
     * position in a LIST: an author who inserts a step at the top moves every
     * later position, so resuming against the edited list would deliver
     * whatever now sits at index 2. That is not a changed flow, it is a
     * scrambled one, and the person it happens to cannot see it.
     */
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []

    // The merchant rewrites the flow completely while the wait is running.
    seedAction([
      { type: 'sendEmail', subject: 'Rewritten first', body: 'x' },
      { type: 'sendEmail', subject: 'Rewritten second', body: 'y' },
      { type: 'sendEmail', subject: 'Rewritten third', body: 'z' },
    ])

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    // The message the person was promised, not index 2 of a different list.
    expect(sent.map((message) => message.subject)).toEqual(['Day three'])
  })

  it('applies the edit to whoever enrolls after it', async () => {
    // The other half: an edit is not ignored, it is scoped. Without this the
    // test above would pass for an implementation that had frozen the flow.
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'first@b.co' })
    seedAction([
      { type: 'wait', delayMinutes: 60 },
      { type: 'sendEmail', subject: 'The new step', body: 'x' },
    ])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'second@b.co' })
    const second = Object.values(enrollments).find(
      (row) => row['email'] === 'second@b.co',
    ) as FlowEnrollment
    sent = []
    await resumeFlowEnrollment(second, enrollmentRef('x'), { nowMs: NOW })

    expect(sent.map((message) => message.subject)).toEqual(['The new step'])
  })

  it('STOPS the flow for everyone inside when it is disabled', async () => {
    // Editing is scoped; turning it off is not. "Off" that keeps mailing the
    // queue for three more days is not off, and this is the control a
    // merchant reaches for when a flow is doing something wrong.
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []
    mockActions['action-1'].enabled = false

    const ending = await resumeFlowEnrollment(enrollment, enrollmentRef(id), {
      nowMs: NOW,
    })

    expect(ending).toBe('stopped')
    expect(sent).toEqual([])
    expect(enrollments[id]).toBeUndefined()
    expect(mockActivity.at(-1)?.result).toBe('skipped')
    expect(mockActivity.at(-1)?.action).toContain('turned off or deleted')
  })

  it('STOPS the flow when the action is a sample, and sends nothing (AGL-4285)', async () => {
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []
    mockActions['action-1'].sample = true

    const ending = await resumeFlowEnrollment(enrollment, enrollmentRef(id), {
      nowMs: NOW,
    })

    expect(ending).toBe('stopped')
    expect(sent).toEqual([])
    expect(enrollments[id]).toBeUndefined()
  })

  it('stops it when the action is deleted outright', async () => {
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []
    mockActions = {}

    expect(
      await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW }),
    ).toBe('stopped')
    expect(sent).toEqual([])
  })

  it('stops it when the plan no longer includes automations', async () => {
    // A three-day wait outlives a downgrade. Resuming would be a free org
    // sending mail on a paid feature.
    seedAction(WELCOME_STEPS)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []
    mockOrg = { plan: 'free' }

    expect(
      await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW }),
    ).toBe('stopped')
    expect(sent).toEqual([])
    expect(mockActivity.at(-1)?.action).toContain('plan no longer includes')
  })
})

describe('an email sent from a flow is still marketing mail', () => {
  const oneWait = [
    { type: 'wait', delayMinutes: 60 },
    { type: 'sendEmail', subject: 'Day one', body: 'a', topicId: 'promotions' },
  ]

  /** The same scheduled step, with no stream of its own named. */
  const withoutTopic = [
    { type: 'wait', delayMinutes: 60 },
    { type: 'sendEmail', subject: 'Day one', body: 'a' },
  ]

  async function resumeOnce() {
    seedAction(oneWait)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sent = []
    const ending = await resumeFlowEnrollment(enrollment, enrollmentRef(id), {
      nowMs: NOW,
    })
    return { id, ending }
  }

  it('asks the consent and topic gate before the sender', async () => {
    await resumeOnce()

    expect(flowGateCalls).toEqual([
      expect.objectContaining({
        hostId: HOST_ID,
        email: 'a@b.co',
        topicId: 'promotions',
        // A step after a wait goes out on the merchant's schedule, so it
        // answers the same question a campaign does.
        scope: 'scheduled',
      }),
    ])
  })

  it('declares itself marketing, so the shared seam applies its three', async () => {
    // The unsubscribe header pair, both suppression lists and the frequency
    // ceiling all ride `marketing: { hostId, siteBase }`. A flow step that
    // omitted it would be the fifth bulk path with no way out — the exact
    // defect the bulk-path audit closed.
    await resumeOnce()

    expect(sent[0].marketing).toEqual(
      expect.objectContaining({ hostId: HOST_ID }),
    )
    expect(sent[0].priority).toBe('bulk')
  })

  it('names the site alone as the sender when the org declared no group', async () => {
    await resumeOnce()

    expect(sent[0].marketing.consentHostIds).toEqual([HOST_ID])
    expect(sent[0].marketing.consentAwaitsConfirmation).toBe(false)
  })

  it('names every site of a declared consent group as the sender (AGL-3310)', async () => {
    /*
     * The gate reads an unsubscribe, a stream left and a pace asked for on ANY
     * of these sites as a refusal of this one — `consent-group-opt-outs
     * .spec.ts` proves it does. This step's part is to hand it the group, off
     * the org the run already holds, and to hand the flow gate that org so
     * the consent and topic questions are asked of the same sender.
     */
    mockOrg = {
      plan: 'pro',
      consentGroups: {
        acme: { name: 'Acme', hostIds: [HOST_ID, 'site-sibling'] },
      },
    }

    await resumeOnce()

    expect(sent[0].marketing.consentHostIds).toEqual(
      [HOST_ID, 'site-sibling'].sort(),
    )
    expect(sent[0].marketing.consentAwaitsConfirmation).toBe(false)
    expect(flowGateCalls.at(-1)?.['org']).toMatchObject({
      consentGroups: { acme: { hostIds: [HOST_ID, 'site-sibling'] } },
    })
  })

  it('tells the gate the group waits for a confirmation click once the org turns it on (AGL-3316)', async () => {
    // The same org read: the switch rides into the send with the group, and
    // the flow gate is handed the org it resolves its own group from.
    mockOrg = {
      plan: 'pro',
      consentGroups: {
        acme: { name: 'Acme', hostIds: [HOST_ID, 'site-sibling'] },
      },
      consentGroupsAwaitConfirmation: true,
    }

    await resumeOnce()

    expect(sent[0].marketing.consentAwaitsConfirmation).toBe(true)
    expect(flowGateCalls.at(-1)?.['org']).toMatchObject({
      consentGroupsAwaitConfirmation: true,
    })
  })

  it('names the STREAM it belongs to, so the opt-out link can', async () => {
    /*
     * The gate mints the recipient's opt-out link, and it points at the
     * preference page — where the stream this message belongs to is one of
     * the things a person can stop instead of all of it. That only works if
     * the send says which stream it was: without it the page opens on every
     * stream the site has and the recipient has to find the one they were
     * trying to leave.
     *
     * It is the SAME resolution the gate above filtered on, through the same
     * `flowSubscriptionTopicId`: a link naming a stream the gate did not check is
     * what two spellings of that rule would produce.
     */
    await resumeOnce()

    expect(sent[0].marketing).toEqual(
      expect.objectContaining({ topicId: 'promotions' }),
    )
    expect(flowGateCalls.at(-1)?.['topicId']).toBe('promotions')
  })

  it('falls back to the DEFAULT stream for a scheduled step that names none', async () => {
    // A scheduled send belongs to the default stream, as a campaign does —
    // so the link it mints can still name one. `''` would leave the
    // preference page unable to say which message the recipient came from.
    seedAction(withoutTopic)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(sent.at(-1)?.marketing).toEqual(
      expect.objectContaining({ topicId: DEFAULT_SUBSCRIPTION_TOPIC_ID }),
    )
  })

  it('is REFUSED for someone who left the topic, and nothing is sent', async () => {
    flowGateRefusal = 'topic-unsubscribed'

    const { id, ending } = await resumeOnce()

    expect(sent).toEqual([])
    // Permanent for this message, so the flow moves on rather than retrying
    // the same refusal every beat for ever.
    expect(ending).toBe('ran')
    expect(enrollments[id]).toBeUndefined()
    expect(mockActivity.at(-1)?.action).toContain('left this email topic')
  })

  it('is REFUSED for someone with no consent basis', async () => {
    flowGateRefusal = 'consent-withheld'

    await resumeOnce()

    expect(sent).toEqual([])
    expect(mockActivity.at(-1)?.action).toContain('no marketing consent record')
  })

  it('is REFUSED for a suppressed address, by the shared seam', async () => {
    // The seam answers this one, so the assertion is that the executor
    // believes it: nothing is retried and the refusal is named.
    sendResult = { sent: false, reason: 'suppressed' }

    const { id, ending } = await resumeOnce()

    expect(ending).toBe('ran')
    expect(enrollments[id]).toBeUndefined()
    expect(mockActivity.at(-1)?.action).toContain('unsubscribed or suppressed')
  })

  it('asks the IMMEDIATE scope for a reply, not the scheduled one', async () => {
    /*
     * The line this draws. An auto-response to the form the visitor just
     * submitted is a reply to their own act, which is exactly what
     * `marketing-send.ts` says marketing is NOT — so it must not be held to
     * the org's full consent policy, whose default mode withholds every
     * address with no record and would therefore refuse every new visitor.
     *
     * But it is not ungated either: the address comes out of the payload, so
     * a stated refusal has to stop it. Which of those two questions gets
     * asked is the whole assertion, and `email-flow-gate.spec.ts` owns what
     * each one answers.
     *
     * Switched to a MAILING by its author (`transactional: false`, AGL-3458):
     * left on, the same step is a transactional reply, below.
     */
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'a', transactional: false }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(flowGateCalls).toEqual([
      expect.objectContaining({ email: 'a@b.co', scope: 'immediate' }),
    ])
    expect(sent).toHaveLength(1)
    // Still transactional: an action run is not resumable.
    expect(sent[0].priority).toBeUndefined()
  })

  it('does not send an immediate reply to somebody who declined', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'a', transactional: false }])
    flowGateRefusal = 'consent-withheld'

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent).toEqual([])
    expect(mockActivity.at(-1)?.action).toContain('declined marketing')
  })
})

describe('a transactional reply to the person’s own submission (AGL-3458)', () => {
  beforeEach(() => {
    mockUnsendable = null
  })

  it('goes out with no unsubscribe: no marketing context, so no header and no opt-out line', async () => {
    // An auto-reply to the form the visitor just filled in — the step every
    // site writes, left as written.
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'We have your message' }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent).toHaveLength(1)
    // `marketing` is what makes the seam add `List-Unsubscribe` and the
    // "Choose which emails you get, or unsubscribe" line.
    expect(sent[0].marketing).toBeUndefined()
    expect(sent[0].headers?.['List-Unsubscribe']).toBeUndefined()
    // Not a mailing, so no marketing-consent question is asked of it.
    expect(flowGateCalls).toEqual([])
    expect(sent[0].priority).toBeUndefined()
  })

  it('still skips a suppressed address — a bounce, a complaint, an opt-out', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'a' }])
    mockUnsendable = ['a@b.co']

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent).toEqual([])
    expect(mockActivity.at(-1)?.action).toContain('unsubscribed or suppressed')
  })

  it('is a reply to a new lead and to a booking too, both the person’s own act', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'a' }], {
      trigger: { event: 'lead' },
    })

    await runEventActions(HOST_ID, 'lead', { email: 'a@b.co', leadId: 'k' })

    expect(sent).toHaveLength(1)
    expect(sent[0].marketing).toBeUndefined()
  })

  it('keeps the unsubscribe when its author switched the reply off', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'a', transactional: false }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent[0].marketing).toEqual(expect.objectContaining({ hostId: HOST_ID }))
  })

  it('keeps the unsubscribe on a step that names an email topic', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'a', topicId: 'promotions' }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent[0].marketing).toEqual(expect.objectContaining({ topicId: 'promotions' }))
  })

  it('keeps the unsubscribe on an event that is not the recipient’s own act', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Moved', body: 'a' }], {
      trigger: { event: 'contactStageChanged' },
    })

    await runEventActions(HOST_ID, 'contactStageChanged', { email: 'a@b.co' })

    expect(sent[0].marketing).toEqual(expect.objectContaining({ hostId: HOST_ID }))
  })

  it('keeps the unsubscribe after a wait, whatever a stored step says', async () => {
    // A document written around the editor's validator: the run still
    // never drops the unsubscribe from mail on the business's schedule.
    seedAction([
      { type: 'wait', delayMinutes: 60 },
      { type: 'sendEmail', subject: 'Day one', body: 'a', transactional: true },
    ])
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(sent[0].marketing).toEqual(expect.objectContaining({ hostId: HOST_ID }))
    expect(sent[0].priority).toBe('bulk')
  })
})

/**
 * BOTH SIDES, ON THE WIRE (AGL-3458). The cases above read what the engine
 * hands the send seam; these read what the seam hands the provider, with the
 * site's marketing gate installed and minting a real opt-out — the setup in
 * which a mailing gains its header pair and its visible link. A reply to the
 * person's own form fill leaves with neither; the same step switched to a
 * mailing, and a step in a topic, leave with both.
 */
describe('what leaves for the provider: a reply carries no unsubscribe, a mailing does', () => {
  const ONE_CLICK = 'https://site.example/api/email/unsubscribe?sig=one-click'
  const PREFERENCES = 'https://site.example/email/preferences?sig=page'
  const env = { ...process.env }
  const realFetch = global.fetch
  let wire: Array<Record<string, any>> = []

  beforeEach(() => {
    mockWire = true
    mockUnsendable = null
    wire = []
    process.env['RESEND_API_KEY'] = 're_test'
    process.env['USAGE_EMAIL_FROM'] = 'Aglyn <noreply@aglyn.com>'
    global.fetch = (async (_url: string, init: { body: string }) => {
      wire.push(JSON.parse(init.body))
      return { ok: true, status: 200, json: async () => ({ id: 'email_1' }), text: async () => '' }
    }) as unknown as typeof fetch
    const { setMarketingSendGate } = jest.requireActual('@aglyn/shared-util-email')
    setMarketingSendGate(async () => ({
      allowed: true,
      unsubscribeUrl: PREFERENCES,
      oneClickUrl: ONE_CLICK,
    }))
  })

  afterEach(() => {
    mockWire = false
    global.fetch = realFetch
    process.env = { ...env }
    jest.requireActual('@aglyn/shared-util-email').setMarketingSendGate(null)
  })

  const everything = (message: Record<string, any>) =>
    `${message['text'] ?? ''}\n${message['html'] ?? ''}`

  it('a form-fill auto-reply: no List-Unsubscribe header, no unsubscribe link or line', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'We have your message' }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(wire).toHaveLength(1)
    expect(Object.keys(wire[0]['headers'] ?? {})).not.toEqual(
      expect.arrayContaining(['List-Unsubscribe']),
    )
    expect(everything(wire[0])).toContain('We have your message')
    expect(everything(wire[0])).not.toContain(PREFERENCES)
    expect(everything(wire[0])).not.toContain(ONE_CLICK)
    expect(everything(wire[0]).toLowerCase()).not.toContain('unsubscribe')
  })

  it('the same step switched to a mailing: the RFC 8058 pair and the visible link', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Thanks', body: 'We have your message', transactional: false }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(wire).toHaveLength(1)
    expect(wire[0]['headers']).toEqual(
      expect.objectContaining({
        'List-Unsubscribe': expect.stringContaining(ONE_CLICK),
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      }),
    )
    expect(everything(wire[0])).toContain(PREFERENCES)
  })

  it('a step in an email topic: still a mailing, with both', async () => {
    seedAction([{ type: 'sendEmail', subject: 'News', body: 'a', topicId: 'promotions' }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(wire[0]['headers']).toEqual(
      expect.objectContaining({ 'List-Unsubscribe': expect.stringContaining(ONE_CLICK) }),
    )
    expect(everything(wire[0])).toContain(PREFERENCES)
  })

  it('an email after a wait: a mailing, with both', async () => {
    seedAction([
      { type: 'wait', delayMinutes: 60 },
      { type: 'sendEmail', subject: 'Day one', body: 'a' },
    ])
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(wire[0]['headers']).toEqual(
      expect.objectContaining({ 'List-Unsubscribe': expect.stringContaining(ONE_CLICK) }),
    )
    expect(everything(wire[0])).toContain(PREFERENCES)
  })
})

describe('the merge tags in an automation’s email (AGL-3458)', () => {
  it('fills the campaign’s short tags from the event’s name, with the fallback for a blank', async () => {
    seedAction([
      { type: 'sendEmail', subject: 'Hi {{firstName|there}}', body: 'Dear {{name|friend}}, {{email}}' },
    ])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co', name: 'Ada Lovelace' })
    await runEventActions(HOST_ID, 'formSubmission', { email: 'c@d.co' })

    expect(sent.map((message) => message.subject)).toEqual(['Hi Ada', 'Hi there'])
    expect(sent[0].text).toContain('Dear Ada Lovelace, a@b.co')
    expect(sent[1].text).toContain('Dear friend, c@d.co')
  })

  it('never sends a tag it cannot fill as its braces', async () => {
    seedAction([{ type: 'sendEmail', subject: 'Hello', body: 'Hi {{frstName}} {{contact.firstName|there}}' }])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    expect(sent[0].text).not.toContain('{{')
    expect(sent[0].text).toContain('Hi  there')
  })
})

describe('the merge tags, from the person the record system holds (AGL-3458)', () => {
  afterEach(() => resetPluginServicesForTests())

  it('fills both spellings from the contact as this site knows them', async () => {
    const { asked } = standInPersonRecords({
      find: () => ({
        kind: 'contact',
        id: 'contact-1',
        email: 'a@b.co',
        data: {
          email: 'a@b.co',
          name: 'Ada Lovelace',
          facets: { [HOST_ID]: { name: 'Countess Ada', jobTitle: 'Analyst' } },
        },
      }),
    })
    seedAction([
      { type: 'sendEmail', subject: 'Hi {{firstName|there}}', body: '{{contact.title|friend}} at {{site.name}}' },
    ])

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co', name: 'Typed Name' })

    expect(sent[0].subject).toBe('Hi Countess')
    expect(sent[0].text).toContain('Analyst at ')
    // Asked as this site, of any kind of record, by the event's address.
    expect(asked[0]).toEqual(
      expect.objectContaining({ hostId: HOST_ID, email: 'a@b.co', onlyVisibleToSite: true, anyKind: true }),
    )
  })

  it('fills them from the lead a lead-routed form filed, when nobody holds a contact', async () => {
    standInPersonRecords({
      find: () => ({
        kind: 'lead',
        id: 'lead-1',
        email: 'a@b.co',
        data: { email: 'a@b.co', name: 'Charles Babbage', company: 'Analytical Engines' },
      }),
    })
    seedAction([{ type: 'sendEmail', subject: 'Hi {{firstName|there}}', body: 'From {{lead.company}}' }], {
      trigger: { event: 'lead' },
    })

    await runEventActions(HOST_ID, 'lead', { email: 'a@b.co', leadId: 'lead-1' })

    expect(sent[0].subject).toBe('Hi Charles')
    expect(sent[0].text).toContain('From Analytical Engines')
  })
})

describe('a refusal a later beat could pass keeps the person in the flow', () => {
  const oneWait = [
    { type: 'wait', delayMinutes: 60 },
    { type: 'sendEmail', subject: 'Day one', body: 'a' },
  ]

  it('leaves the enrollment on the SAME step after a rate-limit', async () => {
    /*
     * DEFERRED IS NOT SENT. The platform's hourly ceiling had no room, and
     * nothing left. Advancing past the step — or deleting the row — would
     * turn "not this hour" into an email nobody ever receives, which is the
     * defect the scheduled-campaign processor and the cart sweep each name.
     */
    seedAction(oneWait)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sendResult = { sent: false, reason: 'rate-limited' }

    const ending = await resumeFlowEnrollment(enrollment, enrollmentRef(id), {
      nowMs: NOW,
    })

    expect(ending).toBe('deferred')
    expect(enrollments[id].status).toBe('waiting')
    expect(enrollments[id].nextStepIndex).toBe(1)
    expect(enrollments[id].resumeAtMs).toBeGreaterThan(NOW)
  })

  it('does the same for a full frequency window', async () => {
    seedAction(oneWait)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sendResult = { sent: false, reason: 'frequency-capped' }

    expect(
      await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW }),
    ).toBe('deferred')
    expect(enrollments[id].status).toBe('waiting')
  })

  it('writes no run-history row for a deferral', async () => {
    // A row per refused beat would bury the runs that did something under a
    // log of the ceiling working.
    seedAction(oneWait)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    const before = mockActivity.length
    sendResult = { sent: false, reason: 'rate-limited' }

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(mockActivity).toHaveLength(before)
  })

  it('sends on the next beat once there is room', async () => {
    seedAction(oneWait)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()
    sendResult = { sent: false, reason: 'rate-limited' }
    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })
    sendResult = { sent: true }
    // The refused attempt handed a message to the sender and got nothing
    // back; what the retry does is the assertion, so the tally starts here.
    sent = []

    await resumeFlowEnrollment(
      enrollments[id] as FlowEnrollment,
      enrollmentRef(id),
      { nowMs: NOW + 60_000 },
    )

    expect(sent.map((message) => message.subject)).toEqual(['Day one'])
    expect(enrollments[id]).toBeUndefined()
  })
})

describe('a step condition is a branch inside the flow', () => {
  it('skips the step whose condition is unmet and keeps going', async () => {
    seedAction([
      {
        type: 'sendEmail',
        subject: 'For subscribers',
        body: 'a',
        when: {
          conditions: [{ field: 'subscribe', op: 'equals', value: 'yes' }],
        },
      },
      { type: 'sendEmail', subject: 'For everybody', body: 'b' },
    ])

    await runEventActions(HOST_ID, 'formSubmission', {
      email: 'a@b.co',
      subscribe: 'no',
    })

    expect(sent.map((message) => message.subject)).toEqual(['For everybody'])
  })

  it('runs it when the condition is met', async () => {
    seedAction([
      {
        type: 'sendEmail',
        subject: 'For subscribers',
        body: 'a',
        when: {
          conditions: [{ field: 'subscribe', op: 'equals', value: 'yes' }],
        },
      },
    ])

    await runEventActions(HOST_ID, 'formSubmission', {
      email: 'a@b.co',
      subscribe: 'yes',
    })

    expect(sent).toHaveLength(1)
  })

  it('ends the flow at a conditional exit, mid-wait', async () => {
    // The abandoned-cart shape: wait, and stop if they came back.
    seedAction([
      { type: 'wait', delayMinutes: 60 },
      {
        type: 'exitFlow',
        when: {
          conditions: [{ field: 'ordered', op: 'equals', value: 'yes' }],
        },
      },
      { type: 'sendEmail', subject: 'Still in your cart', body: 'a' },
    ])
    await runEventActions(HOST_ID, 'formSubmission', {
      email: 'a@b.co',
      ordered: 'yes',
    })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(sent).toEqual([])
    expect(enrollments[id]).toBeUndefined()
  })

  it('sends the reminder when the exit condition is not met', async () => {
    seedAction([
      { type: 'wait', delayMinutes: 60 },
      {
        type: 'exitFlow',
        when: {
          conditions: [{ field: 'ordered', op: 'equals', value: 'yes' }],
        },
      },
      { type: 'sendEmail', subject: 'Still in your cart', body: 'a' },
    ])
    await runEventActions(HOST_ID, 'formSubmission', {
      email: 'a@b.co',
      ordered: 'no',
    })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), { nowMs: NOW })

    expect(sent.map((message) => message.subject)).toEqual([
      'Still in your cart',
    ])
  })
})

describe('a wait for an event carries a timeout branch', () => {
  const withTimeout = [
    { type: 'waitForEvent', eventName: 'orderPaid', timeoutMinutes: 60 * 24 },
    {
      type: 'sendEmail',
      subject: 'You never ordered',
      body: 'a',
      when: { conditions: [{ field: '_waitTimedOut', op: 'notEmpty' }] },
    },
    {
      type: 'sendEmail',
      subject: 'Thanks for ordering',
      body: 'b',
      when: {
        conditions: [
          { field: '_waitTimedOut', op: 'equals', value: 'nothing' },
        ],
      },
    },
  ]

  it('takes the timeout path when the deadline is what woke it', async () => {
    seedAction(withTimeout)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), {
      timedOut: true,
      nowMs: NOW,
    })

    expect(sent.map((message) => message.subject)).toEqual([
      'You never ordered',
    ])
  })

  it('does not take it when the awaited event arrived', async () => {
    seedAction(withTimeout)
    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })
    const [id, enrollment] = onlyEnrollment()

    await resumeFlowEnrollment(enrollment, enrollmentRef(id), {
      timedOut: false,
      nowMs: NOW,
    })

    expect(sent).toEqual([])
  })

  it('stores the awaited event and a deadline, so both wakes are possible', async () => {
    seedAction(withTimeout)

    await runEventActions(HOST_ID, 'formSubmission', { email: 'a@b.co' })

    const [, enrollment] = onlyEnrollment()
    expect(enrollment.awaitingEvent).toBe('orderPaid')
    expect(enrollment.resumeAtMs).toBeGreaterThan(Date.now())
  })
})

describe('enrollInFlow is the only door onto the collection', () => {
  it('stamps every field the sweep and the resume both need', async () => {
    const result = await enrollInFlow({
      hostId: HOST_ID,
      actionId: 'action-1',
      action: { name: 'Series', steps: WELCOME_STEPS as never },
      email: 'A@B.co',
      event: 'formSubmission',
      payload: { email: 'A@B.co' },
      nextStepIndex: 2,
      resumeAtMs: NOW + 1000,
      nowMs: NOW,
    })

    expect(result).toEqual({ enrolled: true, id: expect.any(String) })
    const [, enrollment] = onlyEnrollment()
    expect(enrollment).toEqual(
      expect.objectContaining({
        hostId: HOST_ID,
        actionId: 'action-1',
        status: 'waiting',
        resumeAtMs: NOW + 1000,
        nextStepIndex: 2,
        // Normalized, because the person key is a hash of the normalized
        // address and a row keyed one way and read another finds nobody.
        email: 'a@b.co',
      }),
    )
    expect(enrollment.steps).toHaveLength(3)
  })
})
