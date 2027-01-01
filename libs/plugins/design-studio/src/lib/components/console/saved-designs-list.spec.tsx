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

/** The designs shoppers saved, in the console (AGL-4352). */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SavedDesignsList } from './saved-designs-list'

type Saved = { id: string; locked: boolean; data: Record<string, unknown>; line?: { title: string; summary: string[] }; files: []; updatedAtMs: number }

const design = (id: string, more: Partial<Saved> = {}): Saved => ({
  id,
  locked: false,
  data: { productName: 'Jersey' },
  line: { title: `Kit ${id}`, summary: [`Name: ${id.toUpperCase()}`] },
  files: [],
  updatedAtMs: 1,
  ...more,
})

function open(records: Saved[], { pages = true } = {}) {
  const held = new Map(records.map((record) => [record.id, record]))
  const ok = (value: unknown) => ({ ok: true, value })
  const storage = {
    list: jest.fn(async (_collection: string, options?: { after?: string }) =>
      ok([...held.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).filter((record) => !pages || !options?.after || record.id > options.after).slice(0, 200)),
    ),
    get: jest.fn(async (id: string) => ok(held.get(id))),
    remove: jest.fn(async (id: string) => ok(held.delete(id))),
    fileUrl: () => '/picture',
  }
  render(<SavedDesignsList storage={storage as never} />)
  return { storage, held }
}

it('lists them newest first, finds one by its words, and leaves out a record that only held a file', async () => {
  open([design('a', { updatedAtMs: 1 }), design('b', { updatedAtMs: 9 }), design('c', { line: undefined })])
  expect((await screen.findAllByText(/^Kit/)).map((entry) => entry.textContent)).toEqual(['Kit b', 'Kit a'])
  fireEvent.change(screen.getByLabelText('Find a design'), { target: { value: 'name: a' } })
  expect(screen.getAllByText(/^Kit/).map((entry) => entry.textContent)).toEqual(['Kit a'])
})

it('deletes one after asking, and offers no Delete for one on an order', async () => {
  const { storage } = open([design('a', { data: { inCart: true } }), design('b', { locked: true })])
  await screen.findByText('Kit a')
  expect(screen.getByText('Ordered')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Delete Kit b' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Delete Kit a' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/still in their cart/)).toBeTruthy()
  await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' })))
  expect(storage.remove).toHaveBeenCalledWith('a')
  await waitFor(() => expect(screen.queryByText('Kit a')).toBeNull())
})

it('keeps one that was ordered while the page was open', async () => {
  const { storage, held } = open([design('a')])
  await screen.findByText('Kit a')
  held.set('a', design('a', { locked: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete Kit a' }))
  await act(async () => void fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' })))
  expect(storage.remove).not.toHaveBeenCalled()
  expect(await screen.findByText('Kit a is on an order now, so it stays.')).toBeTruthy()
})

it('reads past the first 200, and stops on a platform that cannot', async () => {
  const many = Array.from({ length: 450 }, (_, at) => design(String(at).padStart(4, '0'), { updatedAtMs: at }))
  const { storage } = open(many)
  await screen.findByText('Kit 0449')
  expect(storage.list).toHaveBeenCalledTimes(3)
  expect(screen.queryByText('Kit 0399')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  expect(screen.getByText('Kit 0399')).toBeTruthy()
})

it('stops when an older platform answers the same designs again', async () => {
  const { storage } = open(Array.from({ length: 250 }, (_, at) => design(String(at).padStart(4, '0'), { updatedAtMs: at })), { pages: false })
  await screen.findByText('Kit 0199')
  expect(storage.list).toHaveBeenCalledTimes(2)
})
