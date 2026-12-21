/**
 * @jest-environment node
 */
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

import { destinationFolders } from './media-library-move'

jest.mock('@aglyn/tenant-data-admin', () => ({
  firebaseAdmin: { firestore: { FieldValue: { serverTimestamp: () => 'now' } } },
  mediaDerivedObjectPaths: () => [],
}))
jest.mock('./media-scope', () => ({
  folderStoragePath: jest.fn(),
  mediaCdnPathUpdate: jest.fn(),
  mediaObjectPath: jest.fn(),
}))

type Folder = { name: string; parentId: string | null }

/** A folders collection held in memory, with a delay on every read and write. */
function library(initial: Record<string, Folder>) {
  const folders = new Map(Object.entries(initial))
  let next = 0
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
  const collection = {
    limit: () => collection,
    get: async () => {
      await tick()
      return {
        docs: [...folders].map(([id, data]) => ({
          id,
          get: (field: keyof Folder) => data[field],
        })),
      }
    },
    doc: (id?: string) => {
      const docId = id ?? `new${next++}`
      return {
        id: docId,
        get: async () => {
          await tick()
          const data = folders.get(docId)
          return { exists: Boolean(data), get: (field: keyof Folder) => data?.[field] }
        },
        set: async (data: Folder) => {
          await tick()
          folders.set(docId, { name: data.name, parentId: data.parentId ?? null })
        },
      }
    },
  }
  return { folders, scopeRef: { collection: () => collection } }
}

describe('destinationFolders', () => {
  it('creates a shared parent folder once when sibling folders move at the same time', async () => {
    const source = library({
      gear: { name: 'Gear', parentId: null },
      nova: { name: 'NOVA', parentId: 'gear' },
      surge: { name: 'SURGE', parentId: 'gear' },
      strike: { name: 'STRIKE', parentId: 'gear' },
    })
    const target = library({})
    const folderFor = destinationFolders({
      from: { scopeRef: source.scopeRef } as never,
      to: { scopeRef: target.scopeRef, collection: 'hosts' } as never,
    })

    const [nova, surge, strike, surgeAgain] = await Promise.all([
      folderFor('nova'),
      folderFor('surge'),
      folderFor('strike'),
      folderFor('surge'),
    ])

    const made = [...target.folders.values()]
    expect(made.filter((folder) => folder.name === 'Gear')).toHaveLength(1)
    expect(made.filter((folder) => folder.name === 'SURGE')).toHaveLength(1)
    expect(made).toHaveLength(4)
    const gearId = [...target.folders].find(([, folder]) => folder.name === 'Gear')?.[0]
    for (const id of [nova, surge, strike]) {
      expect(target.folders.get(id as string)?.parentId).toBe(gearId)
    }
    expect(surgeAgain).toBe(surge)
  })

  it('files into a folder the destination already has', async () => {
    const source = library({ gear: { name: 'Gear', parentId: null } })
    const target = library({ existing: { name: 'gear', parentId: null } })
    const folderFor = destinationFolders({
      from: { scopeRef: source.scopeRef } as never,
      to: { scopeRef: target.scopeRef, collection: 'hosts' } as never,
    })
    expect(await folderFor('gear')).toBe('existing')
    expect(target.folders.size).toBe(1)
  })
})
