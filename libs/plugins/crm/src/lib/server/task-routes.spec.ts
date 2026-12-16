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

/**
 * `crm/task-save` and `crm/task-complete` (AGL-2599) — the two task writes
 * with a side effect outside the document.
 *
 * WHAT THE DOUBLES MODEL, so a false green is visible:
 *
 *  1. The Firestore store below is real enough for what the routes do —
 *     `doc().get()`, `set()`, `update()` with `FieldValue.delete()` honored
 *     as a key removal, and `doc()` minting an id. Every assertion about what
 *     was written reads the store back.
 *  2. `@aglyn/aglyn/server` is the REAL module: `crmScopeTokens`,
 *     `consentGroupForHost`, `isOrgWideMember` and `memberCanSee` are exactly
 *     the rules under test, and doubling them would test the double.
 *  3. The Admin-SDK seams — token verification, org-for-host, membership,
 *     the permission resolver, `notifyUsers` — are spies with the shapes the
 *     real functions answer. `emitHostEvent` is a spy because the workflow
 *     runner is somebody else's suite.
 *  4. The ORGANIZATION variant (AGL-2637) is authorized by the real
 *     `authorizeOrgCaller` over a spied `resolveOrgPermissions` and
 *     `getOrgDoc` — the two facts it reads — so a refusal here is the org
 *     gate refusing, not a double of it.
 */

const verifyIdToken = jest.fn()
const getOrgForHost = jest.fn()
const resolveOrgMembership = jest.fn()
const memberHasOrgPermission = jest.fn()
const notifyUsers = jest.fn()
const emitHostEvent = jest.fn()
const resolveOrgPermissions = jest.fn()
const getOrgDoc = jest.fn()
/** The `nextTaskAtMs` writer (AGL-2661): a spy, because the recompute is the admin library's suite. */
const recomputeCrmNextTaskAt = jest.fn(async () => ({ records: 0, missing: 0 }))

let store: Record<string, Record<string, any>> = {}
let autoId = 0

const DELETE = '__delete'
const SERVER_TIMESTAMP = '__serverTimestamp'

const snapshotFor = (path: string) => ({
  id: path.slice(path.lastIndexOf('/') + 1),
  get exists() {
    return store[path] !== undefined
  },
  get: (field: string) => store[path]?.[field],
  data: () => store[path],
})

const docHandle = (path: string) => ({
  id: path.slice(path.lastIndexOf('/') + 1),
  get: async () => snapshotFor(path),
  set: async (data: Record<string, any>) => {
    store[path] = { ...data }
  },
  update: async (data: Record<string, any>) => {
    if (store[path] === undefined) throw new Error(`update of missing ${path}`)
    const next = { ...store[path] }
    for (const [key, value] of Object.entries(data)) {
      if (value === DELETE) delete next[key]
      else next[key] = value
    }
    store[path] = next
  },
})

const collectionHandle = (path: string) => ({
  doc: (id?: string) => docHandle(`${path}/${id ?? `auto-${++autoId}`}`),
})

const firestoreHandle = {
  collection: (name: string) => ({
    doc: (id: string) => ({
      collection: (sub: string) => collectionHandle(`${name}/${id}/${sub}`),
    }),
  }),
}

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  FieldValue: {
    serverTimestamp: () => '__serverTimestamp',
    delete: () => '__delete',
  },
}))

jest.mock('@aglyn/tenant-runtime', () => ({
  __esModule: true,
  emitHostEvent: (...args: unknown[]) => emitHostEvent(...args),
}))

jest.mock('@aglyn/tenant-runtime/org-permissions', () => ({
  __esModule: true,
  resolveOrgPermissions: (...args: unknown[]) => resolveOrgPermissions(...args),
}))

jest.mock('@aglyn/tenant-data-admin', () => ({
  // The list-fields restamp (AGL-3321) is `crm-records`' own spec's; here a no-op.
  restampCrmListFieldsAt: async () => 'current',
  restampCrmListFieldsOf: async () => ({ restamped: 0, current: 0, missing: 0 }),
  restampCrmListFields: async () => ({ restamped: 0, current: 0, missing: 0 }),
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({ verifyIdToken: (token: string) => verifyIdToken(token) }),
      firestore: () => firestoreHandle,
    }),
  },
  getOrgForHost: (...args: unknown[]) => getOrgForHost(...args),
  getOrgDoc: (...args: unknown[]) => getOrgDoc(...args),
  resolveOrgMembership: (...args: unknown[]) => resolveOrgMembership(...args),
  memberHasOrgPermission: (...args: unknown[]) => memberHasOrgPermission(...args),
  notifyUsers: (...args: unknown[]) => notifyUsers(...args),
}))
// The CRM's own `nextTaskAtMs` writer, doubled at its module; the links it is
// handed are the real ones.
jest.mock('./crm-next-activity', () => ({
  __esModule: true,
  ...jest.requireActual('./crm-next-activity'),
  recomputeCrmNextTaskAt: (...args: unknown[]) => recomputeCrmNextTaskAt(...(args as [])),
}))

import { crmTaskListFields } from '@aglyn/aglyn'
import { crmTaskCompleteHandler, crmTaskSaveHandler } from './task-routes'

const HOST_ID = 'site-1'
/** A site some OTHER organization owns. */
const FOREIGN_HOST = 'foreign-site'
const ORG_ID = 'org-1'
const TASKS = `orgs/${ORG_ID}/crmTasks`
const WRITER = 'editor-uid'
const TEAMMATE = 'teammate-uid'

/** The roster the membership seam answers from; a uid not here is a stranger. */
let roster: Record<string, Record<string, unknown>> = {}
/** The org document both variants read; Starter is the lowest plan carrying the CRM suite. */
let org: Record<string, unknown> = { plan: 'starter' }

async function call(
  handler: typeof crmTaskSaveHandler,
  options: { method?: string; body?: unknown; token?: string | null },
) {
  const { method = 'POST', body, token = 'good-token' } = options
  let status = 0
  let payload: any
  const headers: Record<string, unknown> = {}
  const res: any = {
    status: (code: number) => {
      status = code
      return res
    },
    json: (value: unknown) => {
      payload = value
    },
    send: (value: unknown) => {
      payload = value
    },
    setHeader: (name: string, value: unknown) => {
      headers[name] = value
    },
    redirect: () => undefined,
    end: () => undefined,
  }
  await handler(
    {
      method,
      query: {},
      body,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      cookies: {},
      socket: {},
    } as never,
    res,
  )
  return { status, body: payload, headers }
}

const task = (over: Record<string, unknown> = {}) => ({
  title: 'Call back about the quote',
  kind: 'call',
  priority: 'normal',
  dueAtMs: null,
  assigneeUid: WRITER,
  notes: '',
  contactId: null,
  companyId: null,
  dealId: null,
  ...over,
})

const stored = (): Array<Record<string, any>> =>
  Object.entries(store)
    .filter(([path]) => path.startsWith(`${TASKS}/`))
    .map(([path, data]) => ({ id: path.slice(TASKS.length + 1), ...data }))

beforeEach(() => {
  store = {}
  autoId = 0
  org = { plan: 'starter' }
  roster = {
    [WRITER]: { role: 'editor' },
    [TEAMMATE]: { role: 'editor' },
  }
  verifyIdToken.mockReset().mockResolvedValue({ uid: WRITER })
  getOrgForHost
    .mockReset()
    .mockImplementation(async (hostId: string) =>
      hostId === FOREIGN_HOST ? { orgId: 'org-2', org: {} } : { orgId: ORG_ID, org },
    )
  getOrgDoc
    .mockReset()
    .mockImplementation(async (orgId: string) => (orgId === ORG_ID ? org : null))
  // An org-wide admin holding the permission, unless a test says otherwise.
  resolveOrgPermissions.mockReset().mockResolvedValue({
    orgId: ORG_ID,
    orgWide: true,
    role: 'admin',
    permissions: { 'data.manage': true },
  })
  resolveOrgMembership
    .mockReset()
    .mockImplementation(async (uid: string, orgId: string) =>
      roster[uid] ? { orgId, member: roster[uid] } : null,
    )
  // The key's default: the owner, admins and editors.
  memberHasOrgPermission
    .mockReset()
    .mockImplementation(async (_orgId: string, member: { role?: string } | null) =>
      ['owner', 'admin', 'editor'].includes(String(member?.role)),
    )
  notifyUsers.mockReset().mockResolvedValue(undefined)
  emitHostEvent.mockReset().mockResolvedValue({ alerts: [] })
})

describe('crm/task-save', () => {
  it('answers only POST', async () => {
    const { status, headers } = await call(crmTaskSaveHandler, { method: 'GET' })
    expect(status).toBe(405)
    expect(headers['Allow']).toBe('POST')
  })

  it('refuses a body with no site or no readable task before touching anything', async () => {
    expect((await call(crmTaskSaveHandler, { body: { task: task() } })).status).toBe(400)
    const untitled = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ title: '  ' }) },
    })
    expect(untitled.status).toBe(400)
    expect(untitled.body).toEqual({ error: 'A task needs a title.' })
    expect(getOrgForHost).not.toHaveBeenCalled()
    expect(stored()).toEqual([])
  })

  it('refuses a caller with no token, and one without "Manage data"', async () => {
    const anonymous = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task() },
      token: null,
    })
    expect(anonymous.status).toBe(401)

    roster[WRITER] = { role: 'viewer' }
    const viewer = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task() },
    })
    expect(viewer.status).toBe(403)

    // A custom permission map that revoked `data.manage` refuses an editor.
    roster[WRITER] = { role: 'editor' }
    memberHasOrgPermission.mockResolvedValue(false)
    const revoked = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task() },
    })
    expect(revoked.status).toBe(403)
    expect(revoked.body).toEqual({ error: 'Your role does not include "Manage data" — ask an organization admin' })
    expect(stored()).toEqual([])
  })

  it('a grant of "Manage data" admits a viewer, as the rules do (AGL-4047)', async () => {
    roster[WRITER] = { role: 'viewer' }
    memberHasOrgPermission.mockResolvedValue(true)
    const { status } = await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, task: task() } })
    expect(status).toBe(200)
    expect(stored()).toHaveLength(1)
  })

  it('refuses a suspended member, whatever they hold (AGL-4047)', async () => {
    roster[WRITER] = { role: 'owner', orgSuspended: true }
    memberHasOrgPermission.mockResolvedValue(true)
    const { status } = await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, task: task() } })
    expect(status).toBe(403)
    expect(stored()).toEqual([])
  })

  it('creates a task in the org’s default scope, stamped with the site as provenance, telling nobody about a note to self', async () => {
    const { status, body } = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ contactId: 'c-1', dueAtMs: 1757062800000 }) },
    })
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, taskId: 'auto-1', notified: false })
    const [row] = stored()
    expect(row).toEqual({
      id: 'auto-1',
      title: 'Call back about the quote',
      kind: 'call',
      priority: 'normal',
      dueAtMs: 1757062800000,
      notes: '',
      assigneeUid: WRITER,
      contactId: 'c-1',
      // Nothing said about a reminder: the due time is one (AGL-2659).
      remindAtMs: 1757062800000,
      status: 'open',
      // The org's labels for the meanings, its standard values here (AGL-3517).
      typeLabel: 'Call',
      priorityLabel: 'Normal',
      statusLabel: 'Not Started',
      completedAtMs: null,
      // The org has chosen no default, so the task is the whole org's; the
      // site it was filed from is its provenance.
      visibleTo: ['org'],
      hostId: HOST_ID,
      createdByUid: WRITER,
      createdAt: SERVER_TIMESTAMP,
      updatedAt: SERVER_TIMESTAMP,
      // What the Tasks list searches by (AGL-3321), from the title and scope.
      ...crmTaskListFields({ title: 'Call back about the quote', visibleTo: ['org'] }),
    })
    // Unset optionals are ABSENT, not null — the record cards' equality
    // queries and the "my tasks" view depend on it.
    expect('companyId' in row).toBe(false)
    expect('dealId' in row).toBe(false)
    expect(notifyUsers).not.toHaveBeenCalled()
    // The contact the task names has its next activity recomputed (AGL-2661).
    expect(recomputeCrmNextTaskAt).toHaveBeenCalledWith(firestoreHandle, ORG_ID, [
      { contactId: 'c-1' },
    ])
  })

  it('recomputes next activity for both the record a task leaves and the one it lands on (AGL-2661)', async () => {
    store[`${TASKS}/t-1`] = {
      title: 'Send the deck',
      kind: 'email',
      priority: 'high',
      dueAtMs: 1757062800000,
      notes: '',
      dealId: 'd-old',
      status: 'open',
      visibleTo: ['host:site-1'],
      hostId: HOST_ID,
      createdByUid: WRITER,
    }
    const { status } = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, taskId: 't-1', task: task({ dealId: 'd-new', assigneeUid: null }) },
    })
    expect(status).toBe(200)
    expect(recomputeCrmNextTaskAt).toHaveBeenCalledWith(firestoreHandle, ORG_ID, [
      { dealId: 'd-old' },
      { dealId: 'd-new' },
    ])
  })

  it('stamps the whole org when the org has widened its default scope', async () => {
    org = { plan: 'starter', defaultResourceScope: 'org' }
    await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, task: task() } })
    expect(stored()[0]?.visibleTo).toEqual(['org'])
  })

  it('stamps this site alone when the org keeps its sites apart', async () => {
    org = { plan: 'starter', crm: { defaultRecordScope: 'host' } }
    await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, task: task() } })
    // An undeclared site is a group of one: this site's token alone.
    expect(stored()[0]?.visibleTo).toEqual(['host:site-1'])
  })

  it('leaves an unassigned task with no assignee key at all', async () => {
    await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ assigneeUid: null }) },
    })
    expect('assigneeUid' in stored()[0]).toBe(false)
  })

  it('notifies a teammate the task is handed to, with a link to its record', async () => {
    roster[WRITER] = { role: 'editor', displayName: 'Alex' }
    org = { plan: 'starter', name: 'Acme Co' }
    const { body } = await call(crmTaskSaveHandler, {
      body: {
        hostId: HOST_ID,
        task: task({ assigneeUid: TEAMMATE, dealId: 'd-7', dueAtMs: 1757062800000 }),
      },
    })
    expect(body.notified).toBe(true)
    expect(notifyUsers).toHaveBeenCalledTimes(1)
    const [recipients, payload] = notifyUsers.mock.calls[0]
    expect(recipients).toEqual([TEAMMATE])
    expect(payload).toMatchObject({
      type: 'content.taskAssigned',
      title: 'Task assigned to you',
      link: `/${HOST_ID}/crm/deals/d-7`,
      orgId: ORG_ID,
      hostId: HOST_ID,
    })
    // Who assigned it, in which workspace, and the due time in the CRM's
    // zone with the zone named — never the server's UTC (AGL-3432).
    expect(payload.body).toBe(
      'Alex assigned you a task in Acme Co: Call back about the quote, due Fri, Sep 5, 4:00 AM CDT.',
    )
  })

  it('a task with no due date says so by saying nothing about one, and names the caller from the token', async () => {
    verifyIdToken.mockResolvedValue({ uid: WRITER, name: 'Alex Rivera' })
    await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ assigneeUid: TEAMMATE }) },
    })
    expect(notifyUsers.mock.calls[0][1].body).toBe(
      'Alex Rivera assigned you a task: Call back about the quote.',
    )
  })

  it('links the notification to the tasks list when the task is about nobody', async () => {
    await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ assigneeUid: TEAMMATE }) },
    })
    expect(notifyUsers.mock.calls[0][1].link).toBe(`/${HOST_ID}/crm/tasks`)
  })

  it('refuses an assignee who is not on the roster, and writes nothing', async () => {
    const { status, body } = await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ assigneeUid: 'stranger-uid' }) },
    })
    expect(status).toBe(400)
    expect(body.error).toMatch(/not a member/)
    expect(stored()).toEqual([])
    expect(notifyUsers).not.toHaveBeenCalled()
  })

  describe('updating', () => {
    beforeEach(() => {
      store[`${TASKS}/t-1`] = {
        title: 'Old title',
        kind: 'todo',
        priority: 'normal',
        dueAtMs: null,
        notes: '',
        assigneeUid: TEAMMATE,
        contactId: 'c-1',
        status: 'open',
        completedAtMs: null,
        visibleTo: ['host:site-1'],
        hostId: HOST_ID,
        createdByUid: 'somebody-else',
        createdAt: 'then',
        updatedAt: 'then',
      }
    })

    it('rewrites the editable fields and leaves scope and provenance alone', async () => {
      const { status, body } = await call(crmTaskSaveHandler, {
        body: {
          hostId: HOST_ID,
          taskId: 't-1',
          task: task({ title: 'New title', assigneeUid: TEAMMATE, contactId: null }),
        },
      })
      expect(status).toBe(200)
      expect(body).toEqual({ ok: true, taskId: 't-1', notified: false })
      const row = store[`${TASKS}/t-1`]
      expect(row.title).toBe('New title')
      expect(row.updatedAt).toBe(SERVER_TIMESTAMP)
      // A cleared link comes OFF the document rather than staying behind.
      expect('contactId' in row).toBe(false)
      expect(row.visibleTo).toEqual(['host:site-1'])
      expect(row.createdByUid).toBe('somebody-else')
      expect(row.createdAt).toBe('then')
      expect(row.status).toBe('open')
      // The same assignee is not told twice.
      expect(notifyUsers).not.toHaveBeenCalled()
    })

    it('notifies a NEW assignee and not the one who already had it', async () => {
      roster['third-uid'] = { role: 'editor' }
      await call(crmTaskSaveHandler, {
        body: { hostId: HOST_ID, taskId: 't-1', task: task({ assigneeUid: 'third-uid' }) },
      })
      expect(notifyUsers).toHaveBeenCalledTimes(1)
      expect(notifyUsers.mock.calls[0][0]).toEqual(['third-uid'])
    })

    it('hands a sample task to somebody new without a notice (AGL-4285)', async () => {
      roster['third-uid'] = { role: 'editor' }
      store[`${TASKS}/t-1`].sample = true
      const { body } = await call(crmTaskSaveHandler, {
        body: { hostId: HOST_ID, taskId: 't-1', task: task({ assigneeUid: 'third-uid' }) },
      })
      expect(body).toEqual({ ok: true, taskId: 't-1', notified: false })
      expect(store[`${TASKS}/t-1`].assigneeUid).toBe('third-uid')
      expect(notifyUsers).not.toHaveBeenCalled()
    })

    it('answers 404 for a task that is gone', async () => {
      const { status } = await call(crmTaskSaveHandler, {
        body: { hostId: HOST_ID, taskId: 'nope', task: task() },
      })
      expect(status).toBe(404)
    })

    it('refuses a scoped member whose reach does not include the task', async () => {
      store[`${TASKS}/t-1`].visibleTo = ['host:site-2']
      roster[WRITER] = {
        role: 'editor',
        allHosts: false,
        hostAccess: { [HOST_ID]: 'editor' },
      }
      const { status } = await call(crmTaskSaveHandler, {
        body: { hostId: HOST_ID, taskId: 't-1', task: task() },
      })
      expect(status).toBe(403)
      expect(store[`${TASKS}/t-1`].title).toBe('Old title')
    })
  })
})

/**
 * THE REMINDER A SAVE LEAVES (AGL-2659), through the routes rather than
 * the rule alone: the rule is pinned in `crm-task-reminders.spec.ts`; what
 * is proved here is that each route reads the stored task, applies it, and
 * takes the runner's mark off exactly when the reminder moved.
 */
describe('a task’s reminder (AGL-2659)', () => {
  const DUE = 1757062800000
  const LATER = DUE + 2 * 24 * 60 * 60 * 1000
  const reminded = (over: Record<string, unknown> = {}) => {
    store[`${TASKS}/t-1`] = {
      title: 'Call back',
      kind: 'call',
      priority: 'normal',
      dueAtMs: DUE,
      remindAtMs: DUE,
      reminderSentAtMs: DUE + 60_000,
      notes: '',
      assigneeUid: WRITER,
      status: 'open',
      completedAtMs: null,
      visibleTo: ['host:site-1'],
      hostId: HOST_ID,
      createdByUid: WRITER,
      ...over,
    }
  }
  const save = (over: Record<string, unknown>) =>
    call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, taskId: 't-1', task: task({ dueAtMs: DUE, ...over }) },
    })

  it('gives a new task the reminder the body names, or none, or its due time', async () => {
    await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ dueAtMs: DUE, remindAtMs: DUE - 3_600_000 }) },
    })
    expect(stored()[0].remindAtMs).toBe(DUE - 3_600_000)
    await call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, task: task({ dueAtMs: DUE, remindAtMs: null }) },
    })
    expect(stored()[1].remindAtMs).toBeNull()
    // No due time, nothing said: decided as none, and written so.
    await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, task: task() } })
    expect(stored()[2].remindAtMs).toBeNull()
    expect('remindAtMs' in stored()[2]).toBe(true)
    for (const row of stored()) expect('reminderSentAtMs' in row).toBe(false)
  })

  it('moves a reminder that sat on the old due time, and takes the sent mark off with it', async () => {
    reminded()
    expect((await save({ dueAtMs: LATER })).status).toBe(200)
    const row = store[`${TASKS}/t-1`]
    expect(row.remindAtMs).toBe(LATER)
    expect('reminderSentAtMs' in row).toBe(false)
  })

  it('leaves a reminder somebody set to a time of their own, mark and all', async () => {
    reminded({ remindAtMs: DUE - 3_600_000 })
    await save({ dueAtMs: LATER })
    const row = store[`${TASKS}/t-1`]
    expect(row.remindAtMs).toBe(DUE - 3_600_000)
    expect(row.reminderSentAtMs).toBe(DUE + 60_000)
  })

  it('keeps the mark on a save that changed nothing about the reminder', async () => {
    reminded()
    await save({ title: 'Call back, again' })
    const row = store[`${TASKS}/t-1`]
    expect(row.title).toBe('Call back, again')
    expect(row.remindAtMs).toBe(DUE)
    expect(row.reminderSentAtMs).toBe(DUE + 60_000)
  })

  it('takes a reminder the body names, or clears it, as a new reminder', async () => {
    reminded()
    await save({ remindAtMs: LATER })
    expect(store[`${TASKS}/t-1`].remindAtMs).toBe(LATER)
    expect('reminderSentAtMs' in store[`${TASKS}/t-1`]).toBe(false)
    reminded()
    await save({ remindAtMs: null })
    expect(store[`${TASKS}/t-1`].remindAtMs).toBeNull()
    expect('reminderSentAtMs' in store[`${TASKS}/t-1`]).toBe(false)
  })

  it('completing clears a reminder still owed, and keeps one already sent', async () => {
    reminded({ reminderSentAtMs: undefined })
    delete store[`${TASKS}/t-1`].reminderSentAtMs
    await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskId: 't-1' } })
    expect(store[`${TASKS}/t-1`]).toMatchObject({ status: 'done', remindAtMs: null })

    reminded()
    await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskId: 't-1' } })
    expect(store[`${TASKS}/t-1`]).toMatchObject({
      status: 'done',
      remindAtMs: DUE,
      reminderSentAtMs: DUE + 60_000,
    })
  })
})

describe('a task’s Status, Priority and Type picklists (AGL-3517)', () => {
  const LISTS = `orgs/${ORG_ID}/crmPicklists`
  const save = (over: Record<string, unknown>, taskId?: string) =>
    call(crmTaskSaveHandler, {
      body: { hostId: HOST_ID, ...(taskId ? { taskId } : {}), task: task(over) },
    })

  it('labels a new task with the org’s own name for each meaning', async () => {
    store[`${LISTS}/taskPriority`] = {
      values: [{ id: 'normal', label: 'Medium', active: true }],
      defaultValueId: null,
    }
    expect((await save({})).status).toBe(200)
    expect(stored()[0]).toMatchObject({ priority: 'normal', priorityLabel: 'Medium' })
  })

  it('stores the meaning a named label carries, and refuses one the list does not hold', async () => {
    expect((await save({ kind: 'call', typeLabel: 'meeting', priorityLabel: 'High' })).status).toBe(200)
    expect(stored()[0]).toMatchObject({
      kind: 'meeting',
      typeLabel: 'Meeting',
      priority: 'high',
      priorityLabel: 'High',
    })
    const refused = await save({ typeLabel: 'Fax' })
    expect(refused.status).toBe(400)
    expect(refused.body.error).toBe('Type must be one of: Call, Email, Meeting, To-do.')
    expect(stored()).toHaveLength(1)
  })

  it('relabels an open task with an open status, and refuses one that would complete it', async () => {
    expect((await save({ statusLabel: 'In Progress' })).status).toBe(200)
    const [{ id }] = stored()
    expect(stored()[0]).toMatchObject({ status: 'open', statusLabel: 'In Progress' })
    const refused = await save({ statusLabel: 'Completed' }, id)
    expect(refused.status).toBe(400)
    expect(refused.body.error).toBe('“Completed” completes a task. Tick the task done instead.')
    expect(stored()[0]).toMatchObject({ status: 'open', statusLabel: 'In Progress' })
  })

  it('keeps a label the org has since deactivated on a save that names it again', async () => {
    store[`${LISTS}/taskStatus`] = {
      values: [{ id: 'deferred', label: 'Deferred', active: false }],
      defaultValueId: null,
    }
    store[`${TASKS}/t-9`] = {
      title: 'Later',
      kind: 'todo',
      priority: 'normal',
      status: 'open',
      statusLabel: 'Deferred',
      visibleTo: ['host:site-1'],
      hostId: HOST_ID,
      createdByUid: WRITER,
    }
    expect((await save({ title: 'Later, renamed', statusLabel: 'Deferred' }, 't-9')).status).toBe(200)
    expect(store[`${TASKS}/t-9`]).toMatchObject({ title: 'Later, renamed', statusLabel: 'Deferred' })
  })
})

describe('crm/task-complete', () => {
  const open = () => {
    store[`${TASKS}/t-1`] = {
      title: 'Send the deck',
      kind: 'email',
      priority: 'high',
      dueAtMs: 1757062800000,
      notes: '',
      assigneeUid: TEAMMATE,
      dealId: 'd-7',
      status: 'open',
      completedAtMs: null,
      visibleTo: ['host:site-1'],
      hostId: 'site-origin',
      createdByUid: WRITER,
    }
  }

  it('answers only POST and needs both ids', async () => {
    expect((await call(crmTaskCompleteHandler, { method: 'GET' })).status).toBe(405)
    expect(
      (await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID } })).status,
    ).toBe(400)
    expect(
      (await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskId: 't-1' }, token: null }))
        .status,
    ).toBe(401)
    expect(
      (await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskId: 't-1' } })).status,
    ).toBe(404)
  })

  it('marks the task done and fires taskCompleted with a filterable payload', async () => {
    open()
    const before = Date.now()
    const { status, body } = await call(crmTaskCompleteHandler, {
      body: { hostId: HOST_ID, taskId: 't-1' },
    })
    expect(status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.alreadyDone).toBeUndefined()
    expect(body.completedAtMs).toBeGreaterThanOrEqual(before)
    const row = store[`${TASKS}/t-1`]
    expect(row).toMatchObject({
      status: 'done',
      // The first active done value's label (AGL-3517).
      statusLabel: 'Completed',
      completedAtMs: body.completedAtMs,
      completedByUid: WRITER,
      updatedAt: SERVER_TIMESTAMP,
    })
    expect(emitHostEvent).toHaveBeenCalledTimes(1)
    // On the site whose console ticked the box, not the site that created it.
    expect(emitHostEvent.mock.calls[0][0]).toBe(HOST_ID)
    expect(emitHostEvent.mock.calls[0][1]).toBe('taskCompleted')
    expect(emitHostEvent.mock.calls[0][2]).toEqual({
      taskId: 't-1',
      title: 'Send the deck',
      kind: 'email',
      priority: 'high',
      dueAtMs: 1757062800000,
      completedAtMs: body.completedAtMs,
      completedByUid: WRITER,
      assigneeUid: TEAMMATE,
      createdByUid: WRITER,
      // Absent links are empty strings, so `contactId != ""` is a filter a
      // workflow can write without knowing whether the key exists.
      contactId: '',
      companyId: '',
      dealId: 'd-7',
      taskHostId: 'site-origin',
    })
  })

  it('ticks off a sample task and fires no automation for it (AGL-4285)', async () => {
    open()
    store[`${TASKS}/t-1`].sample = true
    const { status, body } = await call(crmTaskCompleteHandler, {
      body: { hostId: HOST_ID, taskId: 't-1' },
    })
    expect(status).toBe(200)
    expect(body.ok).toBe(true)
    expect(store[`${TASKS}/t-1`].status).toBe('done')
    expect(emitHostEvent).not.toHaveBeenCalled()
  })

  it('is idempotent: a second tick writes nothing and fires nothing', async () => {
    open()
    store[`${TASKS}/t-1`].status = 'done'
    store[`${TASKS}/t-1`].completedAtMs = 1234
    const snapshot = { ...store[`${TASKS}/t-1`] }
    const { status, body } = await call(crmTaskCompleteHandler, {
      body: { hostId: HOST_ID, taskId: 't-1' },
    })
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, completedAtMs: 1234, alreadyDone: true })
    expect(store[`${TASKS}/t-1`]).toEqual(snapshot)
    expect(emitHostEvent).not.toHaveBeenCalled()
  })

  it('refuses a scoped member whose reach does not include the task', async () => {
    open()
    store[`${TASKS}/t-1`].visibleTo = ['host:site-2']
    roster[WRITER] = { role: 'editor', allHosts: false, hostAccess: { [HOST_ID]: 'editor' } }
    const { status } = await call(crmTaskCompleteHandler, {
      body: { hostId: HOST_ID, taskId: 't-1' },
    })
    expect(status).toBe(403)
    expect(store[`${TASKS}/t-1`].status).toBe('open')
    expect(emitHostEvent).not.toHaveBeenCalled()
  })

  it('lets staff complete a task without a membership', async () => {
    open()
    verifyIdToken.mockResolvedValue({ uid: 'staff-uid', staff: true })
    roster = {}
    const { status } = await call(crmTaskCompleteHandler, {
      body: { hostId: HOST_ID, taskId: 't-1' },
    })
    expect(status).toBe(200)
    expect(store[`${TASKS}/t-1`].completedByUid).toBe('staff-uid')
  })
})

/**
 * THE ORGANIZATION VARIANT (AGL-2637): `orgId` in the body instead of a
 * site. Authorized by the org — an org-wide member holding `data.manage`,
 * never a site collaborator — with no reach check against the task, since
 * an org-wide member reads every row. A new task names the site it is
 * filed from beside the org, or none and is the organization's own; a
 * completion emits on the task's OWN site, and an organization task emits
 * nothing. The batch forms answer each task on their own.
 */
describe('crm/task-save at the organization level (AGL-2637)', () => {
  it('refuses a site-scoped member, and an org-wide one without data.manage, writing nothing', async () => {
    resolveOrgPermissions.mockResolvedValue({
      orgId: ORG_ID,
      orgWide: false,
      role: 'editor',
      permissions: { 'data.manage': true },
    })
    const scoped = await call(crmTaskSaveHandler, { body: { orgId: ORG_ID, task: task() } })
    expect(scoped.status).toBe(403)
    resolveOrgPermissions.mockResolvedValue({
      orgId: ORG_ID,
      orgWide: true,
      role: 'admin',
      permissions: {},
    })
    // The permission catalog is what answers `data.manage` (AGL-2843).
    memberHasOrgPermission.mockResolvedValue(false)
    const revoked = await call(crmTaskSaveHandler, { body: { orgId: ORG_ID, task: task() } })
    expect(revoked.status).toBe(403)
    expect(stored()).toEqual([])
    // The site path was never consulted: no site, no site role.
    expect(getOrgForHost).not.toHaveBeenCalled()
  })

  it('creates an ORGANIZATION task — no site, the org token alone — and links its notification to the org hub', async () => {
    const { status, body } = await call(crmTaskSaveHandler, {
      body: { orgId: ORG_ID, task: task({ assigneeUid: TEAMMATE, contactId: 'c-1' }) },
    })
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, taskId: 'auto-1', notified: true })
    const [row] = stored()
    expect(row).toMatchObject({
      hostId: null,
      visibleTo: ['org'],
      createdByUid: WRITER,
      status: 'open',
      contactId: 'c-1',
    })
    const [recipients, payload] = notifyUsers.mock.calls[0]
    expect(recipients).toEqual([TEAMMATE])
    // The `/org` shape the console rewrites onto the organization's hub,
    // and no `hostId` on the notification, because there is none.
    expect(payload.link).toBe('/org/crm/contacts/c-1')
    expect(payload.orgId).toBe(ORG_ID)
    expect('hostId' in payload).toBe(false)
  })

  it("files a task from a site named beside the org, stamped as that site's console would when the org keeps its sites apart", async () => {
    // Kept apart, the site's stamp differs from the org task's `['org']`,
    // so the assertion below can tell which one the route chose.
    org = { plan: 'starter', crm: { defaultRecordScope: 'host' } }
    // No site role on the roster: the org variant reads the org gate — the
    // caller's org-wide membership and the permission catalog — never a
    // site role.
    roster = { [WRITER]: { role: 'admin', allHosts: true }, [TEAMMATE]: { role: 'editor' } }
    const { status } = await call(crmTaskSaveHandler, {
      body: { orgId: ORG_ID, hostId: HOST_ID, task: task({ assigneeUid: TEAMMATE }) },
    })
    expect(status).toBe(200)
    expect(stored()[0]).toMatchObject({ hostId: HOST_ID, visibleTo: ['host:site-1'] })
    const payload = notifyUsers.mock.calls[0][1]
    expect(payload.link).toBe(`/${HOST_ID}/crm/tasks`)
    expect(payload.hostId).toBe(HOST_ID)
  })

  it("refuses a site that is not the organization's own, and writes nothing", async () => {
    const { status, body } = await call(crmTaskSaveHandler, {
      body: { orgId: ORG_ID, hostId: FOREIGN_HOST, task: task() },
    })
    expect(status).toBe(400)
    expect(body.error).toMatch(/not one of this organization/)
    expect(stored()).toEqual([])
  })

  describe('updating', () => {
    beforeEach(() => {
      roster['third-uid'] = { role: 'editor' }
      store[`${TASKS}/t-1`] = {
        title: 'Old title',
        kind: 'todo',
        priority: 'normal',
        dueAtMs: null,
        notes: '',
        assigneeUid: TEAMMATE,
        status: 'open',
        completedAtMs: null,
        // A site the org-level caller holds no site role on.
        visibleTo: ['host:site-2'],
        hostId: 'site-2',
        createdByUid: 'somebody-else',
      }
      store[`${TASKS}/t-org`] = {
        title: 'Renew the insurance',
        kind: 'todo',
        priority: 'normal',
        dueAtMs: null,
        notes: '',
        status: 'open',
        completedAtMs: null,
        visibleTo: ['org'],
        hostId: null,
        createdByUid: WRITER,
      }
    })

    it("rewrites a task whatever site captured it, and links a new assignee to the task's OWN site", async () => {
      const { status } = await call(crmTaskSaveHandler, {
        body: {
          orgId: ORG_ID,
          taskId: 't-1',
          task: task({ title: 'New title', assigneeUid: 'third-uid' }),
        },
      })
      expect(status).toBe(200)
      const row = store[`${TASKS}/t-1`]
      expect(row.title).toBe('New title')
      expect(row.visibleTo).toEqual(['host:site-2'])
      expect(row.hostId).toBe('site-2')
      const payload = notifyUsers.mock.calls[0][1]
      expect(payload.link).toBe('/site-2/crm/tasks')
      expect(payload.hostId).toBe('site-2')
    })

    it('links a new assignee of an organization task to the org hub', async () => {
      await call(crmTaskSaveHandler, {
        body: { orgId: ORG_ID, taskId: 't-org', task: task({ assigneeUid: 'third-uid' }) },
      })
      const payload = notifyUsers.mock.calls[0][1]
      expect(payload.link).toBe('/org/crm/tasks')
      expect('hostId' in payload).toBe(false)
    })

    it('saves a batch in one request, answering each task on its own, asking the roster once', async () => {
      const { status, body } = await call(crmTaskSaveHandler, {
        body: {
          orgId: ORG_ID,
          tasks: [
            { taskId: 't-1', task: task({ assigneeUid: 'third-uid' }) },
            { taskId: 'gone', task: task({ assigneeUid: 'third-uid' }) },
            { taskId: 't-org', task: task({ assigneeUid: 'third-uid' }) },
          ],
        },
      })
      expect(status).toBe(200)
      expect(body).toEqual({
        ok: true,
        results: [
          { taskId: 't-1', ok: true, notified: true },
          { taskId: 'gone', ok: false, error: 'That task no longer exists.' },
          { taskId: 't-org', ok: true, notified: true },
        ],
      })
      expect(store[`${TASKS}/t-1`].assigneeUid).toBe('third-uid')
      expect(store[`${TASKS}/t-org`].assigneeUid).toBe('third-uid')
      // One roster question for one assignee across three tasks, beside the
      // org gate's one for the caller's own `data.manage` (AGL-2843).
      expect(
        resolveOrgMembership.mock.calls.filter(([uid]) => uid === 'third-uid'),
      ).toHaveLength(1)
      expect(resolveOrgMembership).toHaveBeenCalledTimes(2)
      expect(notifyUsers).toHaveBeenCalledTimes(2)
    })

    it('refuses a batch under a site, an empty one, one beyond the cap, and one with an unreadable entry — whole', async () => {
      const entry = { taskId: 't-1', task: task({ title: 'Touched' }) }
      expect(
        (await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, tasks: [entry] } })).status,
      ).toBe(400)
      expect((await call(crmTaskSaveHandler, { body: { orgId: ORG_ID, tasks: [] } })).status).toBe(
        400,
      )
      expect(
        (
          await call(crmTaskSaveHandler, {
            body: { orgId: ORG_ID, tasks: Array.from({ length: 201 }, () => entry) },
          })
        ).status,
      ).toBe(400)
      const unreadable = await call(crmTaskSaveHandler, {
        body: { orgId: ORG_ID, tasks: [entry, { taskId: 't-org', task: task({ title: ' ' }) }] },
      })
      expect(unreadable.status).toBe(400)
      expect(unreadable.body).toEqual({ error: 'A task needs a title.' })
      expect(store[`${TASKS}/t-1`].title).toBe('Old title')
    })
  })
})

describe('crm/task-complete at the organization level (AGL-2637)', () => {
  const open = (id: string, over: Record<string, unknown> = {}) => {
    store[`${TASKS}/${id}`] = {
      title: 'Send the deck',
      kind: 'email',
      priority: 'high',
      dueAtMs: 1757062800000,
      notes: '',
      assigneeUid: TEAMMATE,
      status: 'open',
      completedAtMs: null,
      visibleTo: ['host:site-origin'],
      hostId: 'site-origin',
      createdByUid: WRITER,
      ...over,
    }
  }

  it("completes a task from the org hub, emitting on the task's OWN site", async () => {
    open('t-1')
    const { status, body } = await call(crmTaskCompleteHandler, {
      body: { orgId: ORG_ID, taskId: 't-1' },
    })
    expect(status).toBe(200)
    expect(body.ok).toBe(true)
    expect(store[`${TASKS}/t-1`]).toMatchObject({ status: 'done', completedByUid: WRITER })
    expect(emitHostEvent).toHaveBeenCalledTimes(1)
    expect(emitHostEvent.mock.calls[0][0]).toBe('site-origin')
    expect(emitHostEvent.mock.calls[0][2]).toMatchObject({ taskId: 't-1', taskHostId: 'site-origin' })
  })

  it('completes an ORGANIZATION task with no event to emit — there is no site', async () => {
    open('t-org', { hostId: null, visibleTo: ['org'] })
    const { status } = await call(crmTaskCompleteHandler, {
      body: { orgId: ORG_ID, taskId: 't-org' },
    })
    expect(status).toBe(200)
    expect(store[`${TASKS}/t-org`].status).toBe('done')
    expect(emitHostEvent).not.toHaveBeenCalled()
  })

  it('refuses a site-scoped member, writing nothing', async () => {
    open('t-1')
    resolveOrgPermissions.mockResolvedValue({
      orgId: ORG_ID,
      orgWide: false,
      role: 'editor',
      permissions: { 'data.manage': true },
    })
    const { status } = await call(crmTaskCompleteHandler, {
      body: { orgId: ORG_ID, taskId: 't-1' },
    })
    expect(status).toBe(403)
    expect(store[`${TASKS}/t-1`].status).toBe('open')
    expect(emitHostEvent).not.toHaveBeenCalled()
  })

  it('completes a batch in one request: each answered, a done one as alreadyDone, a missing one refused', async () => {
    open('t-1')
    open('t-2', { status: 'done', completedAtMs: 1234 })
    open('t-org', { hostId: null, visibleTo: ['org'] })
    const { status, body } = await call(crmTaskCompleteHandler, {
      body: { orgId: ORG_ID, taskIds: ['t-1', 't-2', 'gone', 't-org', 't-1'] },
    })
    expect(status).toBe(200)
    expect(body.ok).toBe(true)
    // Deduplicated: five ids, four answers, in order.
    expect(body.results.map((row: { taskId: string }) => row.taskId)).toEqual([
      't-1',
      't-2',
      'gone',
      't-org',
    ])
    expect(body.results[0]).toMatchObject({ ok: true })
    expect(body.results[1]).toEqual({ taskId: 't-2', ok: true, completedAtMs: 1234, alreadyDone: true })
    expect(body.results[2]).toEqual({ taskId: 'gone', ok: false, error: 'That task no longer exists.' })
    expect(body.results[3]).toMatchObject({ ok: true })
    expect(store[`${TASKS}/t-1`].status).toBe('done')
    expect(store[`${TASKS}/t-org`].status).toBe('done')
    // One event: the site task's, on its site. The org task has none.
    expect(emitHostEvent).toHaveBeenCalledTimes(1)
    expect(emitHostEvent.mock.calls[0][0]).toBe('site-origin')
  })

  it('refuses a batch under a site, an empty one, and one beyond the cap', async () => {
    open('t-1')
    expect(
      (await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskIds: ['t-1'] } })).status,
    ).toBe(400)
    expect(
      (await call(crmTaskCompleteHandler, { body: { orgId: ORG_ID, taskIds: [] } })).status,
    ).toBe(400)
    expect(
      (
        await call(crmTaskCompleteHandler, {
          body: { orgId: ORG_ID, taskIds: Array.from({ length: 201 }, (_, i) => `t-${i}`) },
        })
      ).status,
    ).toBe(400)
    expect(store[`${TASKS}/t-1`].status).toBe('open')
  })
})

/**
 * THE PLAN (AGL-2787). A record's tasks are the CRM suite's, included from
 * Starter. `authorizeCrmWriter` asks once it knows the caller, for every
 * route it serves (a save, a completion, and each one's organization form
 * and batch), and it asks of the workspace, so staff acting inside a Free
 * one are refused as a member is.
 */
describe('the plan (AGL-2787)', () => {
  const expectRefused = (answer: { status: number; body: any }) => {
    expect(answer.status).toBe(403)
    expect(answer.body).toMatchObject({ reason: 'plan_required', code: 'crm' })
    expect(answer.body.error).toMatch(/part of the CRM/)
    expect(answer.body.error).toMatch(/Included from Starter/)
  }
  /** A support engineer's token, with no membership in the workspace. */
  const asStaff = () => {
    verifyIdToken.mockResolvedValue({ uid: 'staff-uid', staff: true })
    roster = {}
    resolveOrgPermissions.mockResolvedValue({
      orgId: ORG_ID,
      orgWide: false,
      role: null,
      permissions: {},
    })
  }

  beforeEach(() => {
    org = { plan: 'free' }
    recomputeCrmNextTaskAt.mockClear()
    store[`${TASKS}/t-1`] = {
      title: 'Send the deck',
      kind: 'email',
      priority: 'high',
      dueAtMs: 1757062800000,
      notes: '',
      assigneeUid: TEAMMATE,
      status: 'open',
      completedAtMs: null,
      visibleTo: ['host:site-1'],
      hostId: HOST_ID,
      createdByUid: WRITER,
    }
  })

  describe('crm/task-save', () => {
    it('refuses a Free workspace under a site, saving and notifying nothing', async () => {
      expectRefused(
        await call(crmTaskSaveHandler, {
          body: { hostId: HOST_ID, task: task({ assigneeUid: TEAMMATE }) },
        }),
      )
      expectRefused(
        await call(crmTaskSaveHandler, {
          body: { hostId: HOST_ID, taskId: 't-1', task: task({ title: 'Touched' }) },
        }),
      )
      expect(stored()).toHaveLength(1)
      expect(store[`${TASKS}/t-1`].title).toBe('Send the deck')
      expect(notifyUsers).not.toHaveBeenCalled()
      expect(recomputeCrmNextTaskAt).not.toHaveBeenCalled()
    })

    it('refuses a Free workspace at the organization level, one task or a batch', async () => {
      expectRefused(await call(crmTaskSaveHandler, { body: { orgId: ORG_ID, task: task() } }))
      expectRefused(
        await call(crmTaskSaveHandler, {
          body: { orgId: ORG_ID, tasks: [{ taskId: 't-1', task: task({ title: 'Touched' }) }] },
        }),
      )
      expect(stored()).toHaveLength(1)
      expect(store[`${TASKS}/t-1`].title).toBe('Send the deck')
      expect(notifyUsers).not.toHaveBeenCalled()
    })

    it('refuses staff acting inside a Free workspace the same way, at either level', async () => {
      asStaff()
      expectRefused(
        await call(crmTaskSaveHandler, {
          body: { hostId: HOST_ID, task: task({ assigneeUid: null }) },
        }),
      )
      expectRefused(
        await call(crmTaskSaveHandler, {
          body: { orgId: ORG_ID, task: task({ assigneeUid: null }) },
        }),
      )
      expect(stored()).toHaveLength(1)
    })

    it('tells a viewer about the permission, not the plan', async () => {
      roster[WRITER] = { role: 'viewer' }
      const { status, body } = await call(crmTaskSaveHandler, {
        body: { hostId: HOST_ID, task: task() },
      })
      expect(status).toBe(403)
      expect(body).toEqual({ error: 'Your role does not include "Manage data" — ask an organization admin' })
    })
  })

  describe('crm/task-complete', () => {
    it('refuses a Free workspace under a site, completing and announcing nothing', async () => {
      expectRefused(
        await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskId: 't-1' } }),
      )
      expect(store[`${TASKS}/t-1`].status).toBe('open')
      expect(emitHostEvent).not.toHaveBeenCalled()
      expect(recomputeCrmNextTaskAt).not.toHaveBeenCalled()
    })

    it('refuses a Free workspace at the organization level, one task or a batch', async () => {
      expectRefused(
        await call(crmTaskCompleteHandler, { body: { orgId: ORG_ID, taskId: 't-1' } }),
      )
      expectRefused(
        await call(crmTaskCompleteHandler, { body: { orgId: ORG_ID, taskIds: ['t-1'] } }),
      )
      expect(store[`${TASKS}/t-1`].status).toBe('open')
      expect(emitHostEvent).not.toHaveBeenCalled()
    })

    it('refuses staff acting inside a Free workspace the same way, at either level', async () => {
      asStaff()
      expectRefused(
        await call(crmTaskCompleteHandler, { body: { hostId: HOST_ID, taskId: 't-1' } }),
      )
      expectRefused(
        await call(crmTaskCompleteHandler, { body: { orgId: ORG_ID, taskId: 't-1' } }),
      )
      expect(store[`${TASKS}/t-1`].status).toBe('open')
      expect(emitHostEvent).not.toHaveBeenCalled()
    })
  })

  it('admits Starter, the lowest plan that carries the suite, to both routes', async () => {
    org = { plan: 'starter' }
    const saved = await call(crmTaskSaveHandler, { body: { hostId: HOST_ID, task: task() } })
    expect(saved.status).toBe(200)
    const completed = await call(crmTaskCompleteHandler, {
      body: { hostId: HOST_ID, taskId: 't-1' },
    })
    expect(completed.status).toBe(200)
    expect(store[`${TASKS}/t-1`].status).toBe('done')
    expect(emitHostEvent).toHaveBeenCalledTimes(1)
  })
})
