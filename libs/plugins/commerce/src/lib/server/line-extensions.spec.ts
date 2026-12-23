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

import { registerPluginService } from '@aglyn/aglyn/plugin-manager/plugin-services'
import { LINE_EXTENSION_RESOLVER_CONTRACT } from '../contracts'
import { lockLineExtensions, resolveLineExtensions } from './line-extensions'

const REF = 'dsgn_AAAAAAAAAAAAAAAAAAAA'
const STORED = 'stored_AAAAAAAAAAAAAAAAAAAA'
const locks: string[] = []
const storageLocks: string[] = []

// The platform's plugin storage (AGL-4291), for a plugin with no resolver.
jest.mock('./plugin-record-line', () => ({
  sitePluginAllowed: async (_hostId: string, pluginId: string) => pluginId === 'acme.studio',
  readStoredRecordLine: async (input: { hostId: string; pluginId: string; recordId: string }) =>
    input.hostId === 'h1' && input.recordId === 'stored_AAAAAAAAAAAAAAAAAAAA' && input.pluginId !== 'nobody.home'
      ? {
          line: { title: 'Custom design', summary: ['Front: RILEY'], productId: 'p1', previewFileId: 'f1' },
          files: [{ id: 'f1', name: 'preview.png', contentType: 'image/png', size: 9, uploadedAtMs: 1 }],
          locked: false,
        }
      : null,
  lockStoredRecord: async (input: { recordId: string; checkoutId: string }) => {
    storageLocks.push(`${input.recordId}@${input.checkoutId}`)
  },
}))

beforeAll(() => {
  registerPluginService(
    LINE_EXTENSION_RESOLVER_CONTRACT,
    {
      handles: (pluginId) => pluginId === 'spec.designs',
      resolve: async ({ hostId, ref, productId }) =>
        hostId === 'h1' && ref === REF && productId === 'p1'
          ? { title: 'Custom design', summary: ['Name: RILEY'], previewUrl: '/api/x/preview', files: [] }
          : null,
      lock: async ({ ref, checkoutId }) => {
        locks.push(`${ref}@${checkoutId}`)
      },
    },
    { pluginId: 'spec.designs' },
  )
})

describe('resolveLineExtensions (AGL-4289)', () => {
  it('answers nothing to show for a line without extensions', async () => {
    await expect(resolveLineExtensions('h1', { productId: 'p1' })).resolves.toEqual([])
  })

  it('asks the owner and keeps the line’s own reference', async () => {
    await expect(
      resolveLineExtensions('h1', { productId: 'p1', extensions: [{ pluginId: 'spec.designs', ref: REF }] }),
    ).resolves.toEqual([
      {
        pluginId: 'spec.designs',
        ref: REF,
        title: 'Custom design',
        summary: ['Name: RILEY'],
        previewUrl: '/api/x/preview',
        files: [],
      },
    ])
  })

  it('refuses a record made for another product or site, or with no owner', async () => {
    await expect(
      resolveLineExtensions('h1', { productId: 'p2', extensions: [{ pluginId: 'spec.designs', ref: REF }] }),
    ).resolves.toBeNull()
    await expect(
      resolveLineExtensions('h2', { productId: 'p1', extensions: [{ pluginId: 'spec.designs', ref: REF }] }),
    ).resolves.toBeNull()
    await expect(
      resolveLineExtensions('h1', { productId: 'p1', extensions: [{ pluginId: 'nobody.home', ref: REF }] }),
    ).resolves.toBeNull()
  })

  it('locks each record once the shopper starts paying', async () => {
    await lockLineExtensions('h1', [{ extensions: [{ pluginId: 'spec.designs', ref: REF }] }, {}], 'cs_1')
    expect(locks).toEqual([`${REF}@cs_1`])
  })

  it('reads a plugin’s stored record when no resolver answers for it (AGL-4291)', async () => {
    await expect(
      resolveLineExtensions('h1', { productId: 'p1', extensions: [{ pluginId: 'acme.studio', ref: STORED }] }),
    ).resolves.toEqual([
      {
        pluginId: 'acme.studio',
        ref: STORED,
        title: 'Custom design',
        summary: ['Front: RILEY'],
        previewUrl: `/api/plugin-storage/file?hostId=h1&record=${STORED}&file=f1`,
        files: [{ name: 'preview.png', contentType: 'image/png', size: 9 }],
      },
    ])
    // Another product, or a plugin the site no longer runs.
    await expect(
      resolveLineExtensions('h1', { productId: 'p2', extensions: [{ pluginId: 'acme.studio', ref: STORED }] }),
    ).resolves.toBeNull()
    await expect(
      resolveLineExtensions('h1', { productId: 'p1', extensions: [{ pluginId: 'gone.plugin', ref: STORED }] }),
    ).resolves.toBeNull()
    await lockLineExtensions('h1', [{ extensions: [{ pluginId: 'acme.studio', ref: STORED }] }], 'cs_2')
    expect(storageLocks).toEqual([`${STORED}@cs_2`])
  })
})
