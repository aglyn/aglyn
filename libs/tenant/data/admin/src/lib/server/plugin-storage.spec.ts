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
  handlePluginStorage,
  lockPluginRecord,
  pluginStorageFileResponse,
  readPluginRecordLine,
  removeAccountPluginRecords,
  type PluginStorageCaller,
  type PluginStorageDeps,
  type PluginStorageUploads,
} from './plugin-storage'

/*------------------------------------------
 * A Firestore of plain maps: the calls the handler makes, nothing more
 *-----------------------------------------*/

type Data = Record<string, unknown>

function memoryFirestore() {
  const docs = new Map<string, Data>()
  const snapshot = (path: string) => {
    const data = docs.get(path)
    return {
      id: path.split('/').pop() ?? '',
      exists: !!data,
      data: () => (data ? structuredClone(data) : undefined),
      get: (field: string) => data?.[field],
    }
  }
  const ref = (path: string) => ({
    path,
    id: path.split('/').pop() ?? '',
    get: async () => snapshot(path),
    create: async (data: Data) => {
      if (docs.has(path)) throw new Error('exists')
      docs.set(path, structuredClone(data))
    },
    update: async (patch: Data) => {
      const current = docs.get(path)
      if (!current) throw new Error('missing')
      docs.set(path, { ...current, ...structuredClone(patch) })
    },
    delete: async () => {
      docs.delete(path)
    },
    collection: (name: string) => collection(`${path}/${name}`),
  })
  const collection = (path: string) => {
    const query = (filters: Array<[string, unknown]>, max = Infinity, after = '') => ({
      where: (field: string, _op: string, value: unknown) => query([...filters, [field, value]], max, after),
      orderBy: () => query(filters, max, after),
      startAfter: (id: string) => query(filters, max, id),
      limit: (count: number) => query(filters, count, after),
      get: async () => ({
        docs: [...docs.keys()]
          .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
          .filter((key) => filters.every(([field, value]) => docs.get(key)?.[field] === value))
          .filter((key) => !after || key.slice(path.length + 1) > after)
          .sort()
          .slice(0, max)
          .map(snapshot),
      }),
    })
    return { doc: (id: string) => ref(`${path}/${id}`), ...query([]) }
  }
  const firestore = {
    collection,
    getAll: async (...refs: Array<{ path: string }>) => refs.map((entry) => snapshot(entry.path)),
    runTransaction: async <T>(fn: (transaction: unknown) => Promise<T>) =>
      fn({
        get: (entry: { get(): Promise<unknown> }) => entry.get(),
        update: (entry: { path: string }, patch: Data) => {
          docs.set(entry.path, { ...docs.get(entry.path), ...structuredClone(patch) })
        },
      }),
  }
  return { firestore: firestore as unknown as FirebaseFirestore.Firestore, docs }
}

function fakeUploads() {
  const removed: string[] = []
  const uploads: PluginStorageUploads = {
    mint: async ({ scope }) => ({
      ok: true,
      ticket: `ticket-${scope.purposeId}`,
      upload: { url: 'https://storage.example/upload', fields: {} },
      file: { id: 'f1', name: 'logo.svg', contentType: 'image/svg+xml', size: 10 },
    }),
    finalize: async ({ scope }) => ({
      ok: true,
      file: {
        id: 'f1',
        name: 'logo.svg',
        contentType: 'image/svg+xml',
        size: 10,
        uploadedAtMs: 5,
        path: `hosts/${scope.hostId}/private/uploads/${scope.purpose}/${scope.purposeId}/f1`,
      },
    }),
    remove: async (path) => {
      removed.push(path)
    },
    removeAll: async (scope) => {
      removed.push(`all:${scope.purpose}/${scope.purposeId}`)
    },
    stream: () => {
      const { Readable } = require('node:stream') as typeof import('node:stream')
      return Readable.from([Buffer.from('<svg/>')])
    },
  }
  return { uploads, removed }
}

const PLUGIN = 'acme.design-studio'
const visitor: PluginStorageCaller = { kind: 'visitor', ip: '203.0.113.9' }
const member: PluginStorageCaller = { kind: 'member', uid: 'u1' }

function setup(options: { allowed?: boolean; locked?: boolean } = {}) {
  const memory = memoryFirestore()
  const files = fakeUploads()
  let id = 0
  const deps: PluginStorageDeps = {
    firestore: () => memory.firestore,
    uploads: async () => files.uploads,
    pluginAllowed: async (_hostId, pluginId) => (options.allowed ?? true) && pluginId === PLUGIN,
    siteLocked: async () => options.locked === true,
    now: () => 1_000,
    newRecordId: () => `record_${String(++id).padStart(20, '0')}`,
    newOwnerKey: () => `key_${'k'.repeat(40)}${id}`,
  }
  const call = (caller: PluginStorageCaller, body: Record<string, unknown>) =>
    handlePluginStorage(deps, { hostId: 'h1', pluginId: PLUGIN, ...body }, caller)
  return { ...memory, ...files, deps, call }
}

describe('plugin storage (AGL-4291)', () => {
  it('refuses a plugin the site does not run', async () => {
    const { call } = setup({ allowed: false })
    await expect(call(visitor, { action: 'list', collection: 'templates' })).resolves.toMatchObject({ status: 404 })
  })

  it('shows visitors only published staff records', async () => {
    const { call } = setup()
    const draft = await call(member, { action: 'create', collection: 'templates', data: { name: 'Draft' } })
    await call(member, { action: 'create', collection: 'templates', data: { name: 'Live' }, published: true })
    await call(visitor, { action: 'create', collection: 'templates', data: { name: 'Mine' } })
    const seen = await call(visitor, { action: 'list', collection: 'templates' })
    expect((seen.body['records'] as Array<{ data: Data }>).map((record) => record.data['name'])).toEqual(['Live'])
    const staff = await call(member, { action: 'list', collection: 'templates' })
    expect((staff.body['records'] as unknown[]).length).toBe(2)
    const draftId = (draft.body['record'] as { id: string }).id
    await expect(call(visitor, { action: 'get', recordId: draftId })).resolves.toMatchObject({ status: 404 })
  })

  it('reads a long list on from the last id it answered (AGL-4352)', async () => {
    const { call } = setup()
    for (let at = 0; at < 3; at += 1) await call(visitor, { action: 'create', collection: 'designs' })
    const list = (more: Data) => call(member, { action: 'list', collection: 'designs', includeDrafts: true, ...more })
    const ids = ((await list({})).body['records'] as Array<{ id: string }>).map((record) => record.id).sort()
    const next = (await list({ after: ids[0] })).body['records'] as Array<{ id: string }>
    expect(next.map((record) => record.id).sort()).toEqual(ids.slice(1))
    await expect(list({ after: '../x' })).resolves.toMatchObject({ status: 400 })
  })

  it('gives a visitor a key once, keeps only its hash, and answers to the key', async () => {
    const { call, docs } = setup()
    const made = await call(visitor, { action: 'create', collection: 'designs', data: { text: 'RILEY' } })
    const key = made.body['key'] as string
    const id = (made.body['record'] as { id: string }).id
    expect(key).toMatch(/^key_/)
    const stored = docs.get(`hosts/h1/pluginRecords/${id}`) ?? {}
    expect(JSON.stringify(stored)).not.toContain(key)
    await expect(call(visitor, { action: 'get', recordId: id })).resolves.toMatchObject({ status: 404 })
    await expect(call(visitor, { action: 'get', recordId: id, key })).resolves.toMatchObject({ status: 200 })
    const updated = await call(visitor, { action: 'update', recordId: id, key, data: { text: 'MAX' } })
    expect((updated.body['record'] as { data: Data }).data).toEqual({ text: 'MAX' })
    await expect(
      call(visitor, { action: 'update', recordId: id, key: `key_${'x'.repeat(40)}`, data: {} }),
    ).resolves.toMatchObject({ status: 404 })
    const mine = await call(visitor, {
      action: 'mine',
      collection: 'designs',
      handles: [
        { id, key },
        { id: 'record_99999999999999999999', key },
      ],
    })
    expect((mine.body['records'] as unknown[]).length).toBe(1)
    expect(mine.body['missing']).toEqual(['record_99999999999999999999'])
  })

  it('refuses data over the limit', async () => {
    const { call } = setup()
    await expect(
      call(visitor, { action: 'create', collection: 'designs', data: { big: 'x'.repeat(120 * 1024) } }),
    ).resolves.toMatchObject({ status: 413 })
  })

  it('never lets a visitor change a staff record, nor a member a visitor’s', async () => {
    const { call } = setup()
    const template = await call(member, { action: 'create', collection: 'templates', published: true })
    const templateId = (template.body['record'] as { id: string }).id
    await expect(call(visitor, { action: 'update', recordId: templateId, data: {} })).resolves.toMatchObject({ status: 404 })
    await expect(call(visitor, { action: 'delete', recordId: templateId })).resolves.toMatchObject({ status: 404 })
    const design = await call(visitor, { action: 'create', collection: 'designs' })
    const designId = (design.body['record'] as { id: string }).id
    await expect(call(member, { action: 'update', recordId: designId, data: {} })).resolves.toMatchObject({ status: 403 })
    await expect(call(member, { action: 'delete', recordId: designId })).resolves.toMatchObject({ status: 200 })
  })

  it('keeps files on the record and serves them by both ids', async () => {
    const { call, deps, removed } = setup()
    const made = await call(visitor, { action: 'create', collection: 'designs' })
    const key = made.body['key'] as string
    const id = (made.body['record'] as { id: string }).id
    await expect(
      call(visitor, { action: 'ticket', recordId: id, key, file: { name: 'logo.svg', contentType: 'image/svg+xml', size: 10 } }),
    ).resolves.toMatchObject({ status: 200 })
    const kept = await call(visitor, { action: 'finalize', recordId: id, key, ticket: 't' })
    expect(kept.body['file']).toMatchObject({ id: 'f1', name: 'logo.svg' })
    const read = await call(visitor, { action: 'get', recordId: id, key })
    expect((read.body['record'] as { files: unknown[] }).files).toHaveLength(1)

    const served = await pluginStorageFileResponse(
      deps,
      new URL(`https://site.example/api/plugin-storage/file?hostId=h1&record=${id}&file=f1`),
    )
    expect(served.status).toBe(200)
    expect(served.headers.get('Content-Type')).toBe('image/svg+xml')
    expect(served.headers.get('Content-Security-Policy')).toContain('sandbox')
    await expect(served.text()).resolves.toBe('<svg/>')
    const unknown = await pluginStorageFileResponse(
      deps,
      new URL(`https://site.example/api/plugin-storage/file?hostId=h1&record=${id}&file=f2`),
    )
    expect(unknown.status).toBe(404)

    await call(visitor, { action: 'remove-file', recordId: id, key, fileId: 'f1' })
    expect(removed).toContain(`hosts/h1/private/uploads/plugin-acme_design-studio/${id}/f1`)
    const after = await call(visitor, { action: 'get', recordId: id, key })
    expect((after.body['record'] as { files: unknown[] }).files).toHaveLength(0)
  })

  it('gives a staff record more room for files than a visitor’s (AGL-4301)', async () => {
    const { call, docs } = setup()
    const twenty = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`file${i}`, { name: `v${i}.png`, contentType: 'image/png', size: 1, uploadedAtMs: 1 }]),
    )
    const fill = (id: string) => {
      const path = [...docs.keys()].find((key) => key.endsWith(`/${id}`)) as string
      docs.set(path, { ...docs.get(path), files: twenty })
    }
    const file = { name: 'front.png', contentType: 'image/png', size: 10 }
    const template = await call(member, { action: 'create', collection: 'templates' })
    const templateId = (template.body['record'] as { id: string }).id
    fill(templateId)
    expect((await call(member, { action: 'ticket', recordId: templateId, file })).status).toBe(200)
    const design = await call(visitor, { action: 'create', collection: 'designs' })
    const designId = (design.body['record'] as { id: string }).id
    fill(designId)
    expect((await call(visitor, { action: 'ticket', recordId: designId, key: design.body['key'], file })).status).toBe(409)
  })

  it('serves a staff draft’s files only to a member who may edit the site', async () => {
    const { call, deps } = setup()
    const made = await call(member, { action: 'create', collection: 'templates' })
    const id = (made.body['record'] as { id: string }).id
    await call(member, { action: 'ticket', recordId: id, file: { name: 'front.svg', contentType: 'image/svg+xml', size: 10 } })
    await call(member, { action: 'finalize', recordId: id, ticket: 't' })
    const url = new URL(`https://console.example/api/plugin-storage/file?hostId=h1&record=${id}&file=f1`)
    expect((await pluginStorageFileResponse(deps, url)).status).toBe(404)
    expect((await pluginStorageFileResponse(deps, url, { drafts: true })).status).toBe(200)
  })

  it('locks a record an order holds, and the visitor can no longer change it', async () => {
    const { call, deps } = setup()
    const made = await call(visitor, {
      action: 'create',
      collection: 'designs',
      line: { title: 'Custom design', summary: ['Name: RILEY'], productId: 'p1' },
    })
    const key = made.body['key'] as string
    const id = (made.body['record'] as { id: string }).id
    const line = await readPluginRecordLine(deps, { hostId: 'h1', pluginId: PLUGIN, recordId: id })
    expect(line).toMatchObject({ line: { title: 'Custom design', productId: 'p1' }, locked: false })
    await expect(readPluginRecordLine(deps, { hostId: 'h1', pluginId: 'other.plugin', recordId: id })).resolves.toBeNull()

    await lockPluginRecord(deps, { hostId: 'h1', pluginId: PLUGIN, recordId: id, checkoutId: 'cs_1' })
    await expect(call(visitor, { action: 'update', recordId: id, key, data: {} })).resolves.toMatchObject({
      status: 409,
      body: { code: 'locked' },
    })
    await expect(call(visitor, { action: 'delete', recordId: id, key })).resolves.toMatchObject({ status: 409 })
    await expect(readPluginRecordLine(deps, { hostId: 'h1', pluginId: PLUGIN, recordId: id })).resolves.toMatchObject({
      locked: true,
    })
  })

  it('never puts an unpublished staff record on a line', async () => {
    const { call, deps } = setup()
    const draft = await call(member, { action: 'create', collection: 'templates', line: { title: 'Stock design', summary: [] } })
    const id = (draft.body['record'] as { id: string }).id
    await expect(readPluginRecordLine(deps, { hostId: 'h1', pluginId: PLUGIN, recordId: id })).resolves.toBeNull()
  })

  it('stops serving a file while the site is locked', async () => {
    const { call, deps } = setup({ locked: true })
    const made = await call(visitor, { action: 'create', collection: 'designs' })
    const id = (made.body['record'] as { id: string }).id
    await call(visitor, { action: 'finalize', recordId: id, key: made.body['key'], ticket: 't' })
    const served = await pluginStorageFileResponse(
      deps,
      new URL(`https://site.example/api/plugin-storage/file?hostId=h1&record=${id}&file=f1`),
    )
    expect(served.status).toBe(423)
  })
})

describe('a signed-in visitor’s records (AGL-4346)', () => {
  const ana: PluginStorageCaller = { ...visitor, accountId: 'm-ana' }
  const ben: PluginStorageCaller = { ...visitor, accountId: 'm-ben' }
  const idOf = (outcome: { body: Record<string, unknown> }) => (outcome.body['record'] as { id: string }).id
  const idsOf = (outcome: { body: Record<string, unknown> }) => (outcome.body['records'] as Array<{ id: string }>).map((record) => record.id)
  const mine = { action: 'mine', collection: 'designs' }

  it('belong to the account on every device, with no key, and to nobody else', async () => {
    const { call } = setup()
    const made = await call(ana, { action: 'create', collection: 'designs', data: { text: 'RILEY' } })
    const id = idOf(made)
    expect(made.body['key']).toBeUndefined()
    expect(idsOf(await call(ana, mine))).toEqual([id])
    await expect(call(ana, { action: 'update', recordId: id, data: { text: 'MAX' } })).resolves.toMatchObject({ status: 200 })
    expect(idsOf(await call(ben, mine))).toEqual([])
    for (const stranger of [ben, visitor]) {
      await expect(call(stranger, { action: 'get', recordId: id })).resolves.toMatchObject({ status: 404 })
      await expect(call(stranger, { action: 'update', recordId: id, data: {} })).resolves.toMatchObject({ status: 404, body: { code: 'missing' } })
      await expect(call(stranger, { action: 'delete', recordId: id })).resolves.toMatchObject({ status: 404 })
    }
    expect(JSON.stringify(made.body)).not.toContain('m-ana')
  })

  it('take in what this browser made before, whose key opens nothing from then on', async () => {
    const { call } = setup()
    const made = await call(visitor, { action: 'create', collection: 'designs' })
    const handles = [{ id: idOf(made), key: made.body['key'] }]
    await expect(call(visitor, { action: 'claim', handles })).resolves.toMatchObject({ status: 401, body: { code: 'signed-out' } })
    expect((await call(ana, { ...mine, handles })).body).toMatchObject({ account: true, unclaimed: 1, missing: [] })
    expect((await call(ana, { action: 'claim', handles })).body).toEqual({ claimed: [handles[0].id] })
    expect(idsOf(await call(ana, mine))).toEqual([handles[0].id])
    // The next person at this computer, still holding the key.
    expect((await call(visitor, { ...mine, handles })).body).toMatchObject({ records: [], missing: [handles[0].id] })
    expect((await call(ben, { action: 'claim', handles })).body).toEqual({ claimed: [] })
  })

  it('never take a record whose key is wrong, or a staff record', async () => {
    const { call } = setup()
    const made = await call(visitor, { action: 'create', collection: 'designs' })
    const template = await call(member, { action: 'create', collection: 'designs', published: true })
    const wrong = `key_${'x'.repeat(40)}`
    const handles = [
      { id: idOf(made), key: wrong },
      { id: idOf(template), key: wrong },
    ]
    expect((await call(ana, { action: 'claim', handles })).body).toEqual({ claimed: [] })
  })

  it('go with the account, but for one an order holds', async () => {
    const { call, deps, docs, removed } = setup()
    const kept = idOf(await call(ana, { action: 'create', collection: 'designs' }))
    const gone = idOf(await call(ana, { action: 'create', collection: 'designs' }))
    const other = idOf(await call(ben, { action: 'create', collection: 'designs' }))
    await lockPluginRecord(deps, { hostId: 'h1', pluginId: PLUGIN, recordId: kept, checkoutId: 'cs_1' })
    await expect(removeAccountPluginRecords(deps, { hostId: 'h1', accountId: 'm-ana' })).resolves.toBe(1)
    const at = (id: string) => docs.get(`hosts/h1/pluginRecords/${id}`)
    expect(at(gone)).toBeUndefined()
    expect(at(kept)).toMatchObject({ accountId: '' })
    expect(at(other)).toMatchObject({ accountId: 'm-ben' })
    expect(removed).toEqual([`all:plugin-acme_design-studio/${gone}`])
  })
})

describe('the dev loop’s plugins (AGL-4291)', () => {
  it('names local bundles only outside production and with the opt-in', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { devBundlePluginIds } = require('./plugin-storage-deps') as typeof import('./plugin-storage-deps')
    const bundles = 'aglyn.design-studio=http://localhost:5173/plugin.bundle.mjs, other=http://x/y.mjs'
    expect(devBundlePluginIds({ NODE_ENV: 'development', NEXT_PUBLIC_PLUGIN_DEV: 'enabled', NEXT_PUBLIC_PLUGIN_DEV_BUNDLES: bundles })).toEqual([
      'aglyn.design-studio',
      'other',
    ])
    expect(devBundlePluginIds({ NODE_ENV: 'production', NEXT_PUBLIC_PLUGIN_DEV: 'enabled', NEXT_PUBLIC_PLUGIN_DEV_BUNDLES: bundles })).toEqual([])
    expect(devBundlePluginIds({ NODE_ENV: 'development', NEXT_PUBLIC_PLUGIN_DEV_BUNDLES: bundles })).toEqual([])
  })
})
