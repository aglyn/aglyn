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
  cleanPluginRecordData,
  cleanPluginRecordLine,
  createPluginStorage,
  pluginRecordFileUrl,
  pluginRecordUploadPurpose,
  pluginStorageFor,
  PLUGIN_STORAGE_CONTRACT,
  type PluginRecordHandle,
  type PluginStorageTransport,
} from './plugin-records'
import { registerPluginService, resetPluginServicesForTests } from '../plugin-manager/plugin-services'

const ID = 'record_AAAAAAAAAAAAAAAAAAAA'
const KEY = `key_${'k'.repeat(40)}`

function memoryTransport(answers: Array<{ status: number; body: Record<string, unknown> }>, signedIn = false) {
  const sent: Array<Record<string, unknown>> = []
  let handles: PluginRecordHandle[] = []
  const transport: PluginStorageTransport = {
    surface: 'site',
    fileUrl: pluginRecordFileUrl,
    signIn: { signedIn: () => signedIn, onChange: () => () => undefined },
    keys: { read: () => handles, write: (_h, _p, next) => void (handles = next) },
    async post(body) {
      sent.push(body)
      return answers.shift() ?? { status: 500, body: {} }
    },
  }
  return { transport, sent, handles: () => handles }
}

describe('plugin records (AGL-4291)', () => {
  afterEach(() => resetPluginServicesForTests())

  it('cleans what a line shows', () => {
    expect(cleanPluginRecordLine({ title: '  Custom\u0000 design ', summary: ['A', 3, ''], productId: 'p/1' })).toEqual({
      title: 'Custom  design',
      summary: ['A'],
    })
    expect(cleanPluginRecordLine({ summary: ['no title'] })).toBeNull()
  })

  it('takes only a plain object under the limit as data', () => {
    expect(cleanPluginRecordData(undefined)).toEqual({})
    expect(cleanPluginRecordData([1])).toBeNull()
    expect(cleanPluginRecordData({ big: 'x'.repeat(200 * 1024) })).toBeNull()
    expect(cleanPluginRecordData({ a: { b: 1 } })).toEqual({ a: { b: 1 } })
  })

  it('names a plugin’s upload purpose as a path segment', () => {
    expect(pluginRecordUploadPurpose('acme.design-studio')).toBe('plugin-acme_design-studio')
  })

  it('remembers a visitor’s key, sends it back, and forgets records the site no longer has', async () => {
    const record = { id: ID, pluginId: 'acme.x', collection: 'designs' }
    const { transport, sent, handles } = memoryTransport([
      { status: 200, body: { record, key: KEY } },
      { status: 200, body: { record } },
      { status: 200, body: { records: [], missing: [ID] } },
    ])
    const storage = createPluginStorage('h1', 'acme.x', transport)
    const made = await storage.create({ collection: 'designs', data: { text: 'RILEY' } })
    expect(made.ok).toBe(true)
    expect(handles()).toEqual([{ id: ID, key: KEY }])
    await storage.update(ID, { data: { text: 'MAX' } })
    expect(sent[1]).toMatchObject({ action: 'update', hostId: 'h1', pluginId: 'acme.x', recordId: ID, key: KEY })
    await storage.mine('designs')
    expect(handles()).toEqual([])
  })

  it('asks for a signed-in visitor’s records with no key, and moves this browser’s into the account (AGL-4346)', async () => {
    const record = { id: ID, pluginId: 'acme.x', collection: 'designs' }
    const { transport, sent, handles } = memoryTransport(
      [
        { status: 200, body: { records: [], missing: [], account: true, unclaimed: 0 } },
        { status: 200, body: { record, key: KEY } },
        { status: 200, body: { records: [record], missing: [], account: true, unclaimed: 1 } },
        { status: 200, body: { claimed: [ID] } },
      ],
      true,
    )
    const storage = createPluginStorage('h1', 'acme.x', transport)
    expect(storage.signedIn()).toBe(true)
    await storage.mine('designs')
    expect(sent[0]).toMatchObject({ action: 'mine', handles: [] })
    await storage.create({ collection: 'designs' })
    await expect(storage.mine('designs')).resolves.toEqual({ ok: true, value: [record] })
    expect(sent[3]).toMatchObject({ action: 'claim', handles: [{ id: ID, key: KEY }] })
    expect(handles()).toEqual([])
  })

  it('asks nothing for a visitor who made nothing and is not signed in', async () => {
    const { transport, sent } = memoryTransport([])
    await expect(createPluginStorage('h1', 'acme.x', transport).mine('designs')).resolves.toEqual({ ok: true, value: [] })
    expect(sent).toEqual([])
  })

  it('answers a refusal in words', async () => {
    const { transport } = memoryTransport([{ status: 409, body: { error: 'Locked.', code: 'locked' } }])
    await expect(createPluginStorage('h1', 'acme.x', transport).update(ID, {})).resolves.toEqual({
      ok: false,
      error: 'Locked.',
      code: 'locked',
    })
  })

  it('answers the platform’s registration only, never a plugin’s', () => {
    const { transport } = memoryTransport([])
    registerPluginService(
      PLUGIN_STORAGE_CONTRACT,
      { forPlugin: (hostId, pluginId) => ({ ...createPluginStorage(hostId, pluginId, transport), surface: 'console' as const }) },
      { pluginId: 'sneaky.plugin' },
    )
    expect(pluginStorageFor('h1', 'acme.x').surface).toBe('site')
  })
})
