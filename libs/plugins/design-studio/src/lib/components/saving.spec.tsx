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
 * What the studio saves (AGL-4344, AGL-4345, AGL-4346): a design in the cart
 * stays as it is and the next one is a new record, designs are named and
 * renamed, a color outside the palette is kept where the zone allows it, one
 * unfinished design comes back, and signing in or out changes whose they are.
 */

import { SiteContext, type PluginRecordView } from '@aglyn/aglyn'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const template = {
  name: 'Team jersey',
  productIds: ['jersey'],
  requireLogoRights: false,
  palettes: [{ id: 'kit', name: 'Kit', colors: [{ name: 'Red', hex: '#d00000' }] }],
  views: [{ id: 'back', name: 'Back', widthIn: 20, heightIn: 28 }],
  zones: [
    { id: 'name', viewId: 'back', kind: 'text', label: 'Name', maxLength: 14 },
    { id: 'number', viewId: 'back', kind: 'number', label: 'Number', maxLength: 3 },
    { id: 'base', viewId: 'back', kind: 'color', label: 'Jersey color', paletteId: 'kit', anyColor: true },
    { id: 'chest', viewId: 'back', kind: 'logo', label: 'Chest logo', maxLogos: 2 },
  ],
  savedName: [{ choice: 'Design' }, { zoneId: 'name' }, { zoneId: 'number' }],
}

type Stored = Omit<PluginRecordView, 'files'> & { files: PluginRecordView['files'] }

/** The site's records, kept in memory, as the platform answers them. */
function fakeStorage() {
  const records = new Map<string, Stored>()
  let made = 0
  let clock = 100
  let files = 0
  let signedIn = false
  const listeners = new Set<(now: boolean) => void>()
  const ok = <T,>(value: T) => ({ ok: true as const, value })
  const missing = { ok: false as const, error: 'That is no longer here.', code: 'missing' }
  return {
    records,
    of: (collection: string) => [...records.values()].filter((record) => record.collection === collection),
    signIn(now: boolean) {
      signedIn = now
      listeners.forEach((listener) => listener(now))
    },
    signedIn: () => signedIn,
    onSignInChange(listener: (now: boolean) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    list: jest.fn(async () => ok([{ id: 't1', collection: 'templates', data: template, files: [], updatedAtMs: 1, locked: false }])),
    mine: jest.fn(async (collection: string) =>
      ok([...records.values()].filter((record) => record.collection === collection).sort((a, b) => b.updatedAtMs - a.updatedAtMs)),
    ),
    get: jest.fn(async (id: string) => (records.has(id) ? ok(records.get(id)) : missing)),
    create: jest.fn(async (input: { collection: string; data: Record<string, unknown> }) => {
      made += 1
      const record = { id: `r${made}`, collection: input.collection, data: input.data, files: [], locked: false, updatedAtMs: ++clock } as unknown as Stored
      records.set(record.id, record)
      return ok(record)
    }),
    update: jest.fn(async (id: string, input: Partial<Stored>) => {
      const current = records.get(id)
      if (!current) return missing
      if (current.locked) return { ok: false as const, error: 'Locked.', code: 'locked' }
      const next = { ...current, ...(JSON.parse(JSON.stringify(input)) as Partial<Stored>), updatedAtMs: ++clock } as Stored
      records.set(id, next)
      return ok(next)
    }),
    remove: jest.fn(async (id: string) => {
      records.delete(id)
      return ok(true as const)
    }),
    upload: jest.fn(async (id: string, file: { name: string; type?: string }) => {
      files += 1
      const kept = { id: `f${files}`, name: file.name, contentType: file.type ?? '', size: 1, uploadedAtMs: 1 }
      const record = records.get(id) as Stored
      records.set(id, { ...record, files: [...record.files, kept] })
      return { ok: true as const, file: kept }
    }),
    removeFile: jest.fn(async (id: string, fileId: string) => {
      const record = records.get(id)
      if (record) records.set(id, { ...record, files: record.files.filter((file) => file.id !== fileId) })
      return ok(true as const)
    }),
    fileUrl: (id: string, fileId: string) => `/file/${id}/${fileId}`,
  }
}

let storage: ReturnType<typeof fakeStorage>
type Source = { prepare(): Promise<{ ref: string } | null>; revision?: string }
let source: Source | null
const choose = jest.fn()
const product = { hostId: 'h1', dataHostId: 'h1', productId: 'jersey', productName: 'Jersey', variantId: null, options: { Design: 'Strike Shadow' }, ready: true, choose }
/** The product as the page has it; a page still reading it knows no id yet. */
let productNow: typeof product = product
const service = { useProduct: () => productNow, useLineExtensionSource: (next: Source | null) => void (source = next) }

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  resolvePluginService: () => service,
  pluginStorageFor: () => storage,
}))
jest.mock('./measure', () => ({ ...jest.requireActual('./measure'), loadFonts: async () => undefined, measureLetters: () => null }))

// Imported after the mock, so the studio finds the stand-in store and storage.
import { DesignFields } from './fields'
import { MyDesigns } from './my-designs'
import { DesignSave, DesignStartOver, DesignUndo } from './pieces'
import { DesignStudio } from './studio'

async function setup(props: Record<string, unknown> = {}, saveProps: Record<string, unknown> = {}, designsProps: Record<string, unknown> = {}) {
  const page = render(
    <DesignStudio {...props}>
      <DesignFields show="all" />
      <DesignUndo />
      <DesignStartOver confirm={false} />
      <DesignSave {...saveProps} />
      <MyDesigns {...designsProps} />
    </DesignStudio>,
  )
  await screen.findByLabelText('Name')
  return page
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const add = async () => {
  let ref: string | undefined
  await act(async () => {
    ref = (await source?.prepare())?.ref
  })
  return ref as string
}
const names = (record: Stored | undefined) => (record?.data['values'] as Record<string, { text?: string }>)['name']?.text

beforeEach(() => {
  storage = fakeStorage()
  source = null
  productNow = product
  choose.mockClear()
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(['logo']) })) as unknown as typeof fetch
})
afterEach(() => {
  jest.useRealTimers()
  window.history.replaceState(null, '', '/')
})

describe('a design in the cart (AGL-4344)', () => {
  it('stays as it is: the next design is a record of its own', async () => {
    await setup()
    type('Name', 'ONE')
    const first = await add()
    expect(await screen.findByRole('button', { name: 'Editing' })).toBeTruthy()
    type('Name', 'TWO')
    expect(screen.queryByRole('button', { name: 'Editing' })).toBeNull()
    const second = await add()
    expect(second).not.toBe(first)
    expect(names(storage.records.get(first))).toBe('ONE')
    expect(names(storage.records.get(second))).toBe('TWO')
  })

  it('added again unchanged is the same record, so the line’s quantity goes up', async () => {
    await setup()
    type('Name', 'ONE')
    expect(await add()).toBe(await add())
    expect(storage.of('designs')).toHaveLength(1)
  })

  it('stays as it is when it is opened from My designs on a later visit', async () => {
    const { unmount } = await setup()
    type('Name', 'ONE')
    const first = await add()
    unmount()
    await setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }))
    expect(field('Name').value).toBe('ONE')
    type('Name', 'TWO')
    await act(async () => press('Save design'))
    await waitFor(() => expect(storage.of('designs')).toHaveLength(2))
    expect(names(storage.records.get(first))).toBe('ONE')
  })

  it('gives the new design its own copy of the logo, and says so when it can’t', async () => {
    await setup()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await act(async () => void fireEvent.change(input, { target: { files: [Object.assign(new File(['<svg/>'], 'sponsor.svg', { type: 'image/svg+xml' }), { text: async () => '<svg/>' })] } }))
    await screen.findByText('sponsor.svg')
    const first = await add()
    type('Name', 'TWO')
    ;(globalThis.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'))
    await expect(source?.prepare()).rejects.toThrow('could not be copied')
    const second = await add()
    const logos = (id: string) => (storage.records.get(id)?.data['values'] as Record<string, { fileIds?: string[] }>)['chest'].fileIds
    expect(logos(second)).toHaveLength(1)
    expect(logos(second)).not.toEqual(logos(first))
    expect(storage.records.get(second)?.files.map((file) => file.name)).toEqual(['sponsor.svg'])
    expect(storage.records.get(first)?.files.map((file) => file.name)).toEqual(['sponsor.svg'])
  })

  it('tells the store when what it would attach changes, and not when it is only saved', async () => {
    await setup()
    type('Name', 'ONE')
    const before = source?.revision
    await add()
    expect(source?.revision).toBe(before)
    type('Name', 'TWO')
    expect(source?.revision).not.toBe(before)
  })
})

describe('names and colors (AGL-4345)', () => {
  it('names a saved design by the template’s parts, and lets the shopper rename it', async () => {
    await setup()
    type('Name', 'SAMPEY')
    type('Number', '24')
    await act(async () => press('Save design'))
    expect(await screen.findByText('Strike Shadow · SAMPEY #24')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Rename Strike Shadow · SAMPEY #24' }))
    fireEvent.change(screen.getByLabelText('Design name'), { target: { value: 'Race day' } })
    await act(async () => press('Save name'))
    expect(await screen.findByText('Race day')).toBeTruthy()
    expect(storage.of('designs')[0].line?.title).toBe('Race day')

    // Saving again keeps the shopper's name.
    type('Number', '7')
    await act(async () => press('Save changes'))
    await waitFor(() => expect(storage.of('designs')[0].line?.summary.join()).toContain('7'))
    expect(storage.of('designs')[0].line?.title).toBe('Race day')
  })

  it('takes a color of the shopper’s own beside the palette, undone as one change', async () => {
    await setup()
    const own = field('Jersey color: any other color')
    fireEvent.change(own, { target: { value: '#123456' } })
    fireEvent.change(own, { target: { value: '#12ab34' } })
    const ref = await add()
    expect((storage.records.get(ref)?.data['values'] as Record<string, { color?: string }>)['base'].color).toBe('#12ab34')
    expect(storage.records.get(ref)?.line?.summary).toContain('Jersey color: Custom color (#12ab34)')
    press('Undo')
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveProperty('disabled', true)
  })
})

describe('the unfinished design (AGL-4346)', () => {
  const pause = () => act(async () => void (await jest.advanceTimersByTimeAsync(2500)))

  it('is kept as the shopper works, one for the product, and comes back', async () => {
    jest.useFakeTimers()
    const { unmount } = await setup({ autoSave: true })
    type('Name', 'ONE')
    await pause()
    type('Name', 'ONE MORE')
    await pause()
    expect(storage.of('drafts')).toHaveLength(1)
    expect(storage.of('designs')).toHaveLength(0)
    unmount()

    await setup({ autoSave: true })
    await waitFor(() => expect(field('Name').value).toBe('ONE MORE'))
    expect(choose).toHaveBeenCalledWith({ Design: 'Strike Shadow' })
    expect(screen.queryByText('My designs')).toBeNull()
  })

  it('goes once the design is saved, added or started over', async () => {
    jest.useFakeTimers()
    await setup({ autoSave: true })
    type('Name', 'ONE')
    await pause()
    await act(async () => press('Save design'))
    await pause()
    expect(storage.of('drafts')).toHaveLength(0)
    type('Name', 'TWO')
    await pause()
    expect(storage.of('drafts')).toHaveLength(1)
    await act(async () => press('Start over'))
    await pause()
    expect(storage.of('drafts')).toHaveLength(0)
  })

  it('keeps nothing when the store has it off', async () => {
    jest.useFakeTimers()
    await setup()
    type('Name', 'ONE')
    await pause()
    expect(storage.of('drafts')).toHaveLength(0)
  })

  it('remembers that the design it came from is in the cart', async () => {
    jest.useFakeTimers()
    const { unmount } = await setup({ autoSave: true })
    type('Name', 'ONE')
    const first = await add()
    type('Name', 'TWO')
    await pause()
    unmount()
    await setup({ autoSave: true })
    await waitFor(() => expect(field('Name').value).toBe('TWO'))
    expect(await add()).not.toBe(first)
    expect(names(storage.records.get(first))).toBe('ONE')
  })
})

describe('the shopper’s account (AGL-4346)', () => {
  it('offers the sign-in to a shopper who is not signed in, and says where a design went', async () => {
    await setup({}, { href: '/account' })
    expect(screen.getByText(/keep your designs on every device/)).toBeTruthy()
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    expect(await screen.findByText(/on this device/)).toBeTruthy()
    await act(async () => storage.signIn(true))
    expect(screen.queryByText(/keep your designs on every device/)).toBeNull()
    await act(async () => press('Save design'))
    expect(await screen.findByText(/Saved to your account/)).toBeTruthy()
  })

  it('keeps the design in hand while the shopper goes to sign in, though the store keeps no unfinished ones', async () => {
    const { unmount } = await setup({}, { href: '#account' })
    type('Name', 'ONE')
    await act(async () => void fireEvent.click(screen.getByRole('link', { name: 'Sign in' })))
    await waitFor(() => expect(storage.of('drafts')).toHaveLength(1))
    unmount()
    storage.signIn(true)
    await setup({}, { href: '#account' })
    await waitFor(() => expect(field('Name').value).toBe('ONE'))
    await waitFor(() => expect(storage.of('drafts')).toHaveLength(0))
  })

  it('offers nothing with no sign-in page set', async () => {
    await setup()
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull()
  })

  it('puts the design away when the shopper signs out', async () => {
    storage.signIn(true)
    await setup()
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    await act(async () => storage.signIn(false))
    expect(field('Name').value).toBe('')
    expect(within(document.body).getByRole('button', { name: 'Undo' })).toHaveProperty('disabled', true)
  })
})

describe('My designs on a page with no studio (AGL-4348)', () => {
  const accountPage = (props: Record<string, unknown> = {}) =>
    render(
      <SiteContext.Provider value={{ hostId: 'h1' }}>
        <MyDesigns {...props} />
      </SiteContext.Provider>,
    )
  /** Saves one design on the jersey's page and leaves it. */
  const saveOne = async (name = 'ONE') => {
    window.history.replaceState(null, '', '/products/jersey')
    const { unmount } = await setup()
    type('Name', name)
    await act(async () => press('Save design'))
    unmount()
    window.history.replaceState(null, '', '/account')
  }
  const link = (name: RegExp) => screen.findByRole('link', { name }) as Promise<HTMLAnchorElement>

  it('lists every product’s designs, each opening on the page it was made on', async () => {
    await saveOne()
    const [jersey] = storage.of('designs')
    storage.records.set('pants', { ...jersey, id: 'pants', data: { ...jersey.data, productId: 'pants', productName: 'Pants', page: '/products/pants', title: 'Race pants' } })
    accountPage()
    expect((await link(/^Open Strike Shadow · ONE/)).getAttribute('href')).toBe(`/products/jersey?design=${jersey.id}`)
    expect((await link(/^Open Race pants/)).getAttribute('href')).toBe('/products/pants?design=pants')
    expect(screen.getByText(/^Jersey · /)).toBeTruthy()
  })

  it('opens the design the address names, over the unfinished one, and clears the address', async () => {
    await saveOne()
    const [saved] = storage.of('designs')
    await storage.create({ collection: 'drafts', data: { templateId: 't1', productId: 'jersey', design: { ...saved.data, values: { name: { text: 'DRAFT' } } }, files: [] } })
    window.history.replaceState(null, '', `/products/jersey?ref=mail&design=${saved.id}`)
    await setup({ autoSave: true })
    await waitFor(() => expect(field('Name').value).toBe('ONE'))
    expect(screen.getByRole('button', { name: 'Editing' })).toBeTruthy()
    expect(window.location.search).toBe('?ref=mail')
    press('Undo')
    expect(field('Name').value).toBe('DRAFT')
  })

  it('waits for the product’s own template when another one loads first', async () => {
    await saveOne()
    const [saved] = storage.of('designs')
    window.history.replaceState(null, '', `/products/jersey?design=${saved.id}`)
    const [own] = (await storage.list()).value
    const answer = { ok: true as const, value: [{ ...own, id: 't0', data: { ...template, productIds: ['pants'], zones: [{ ...template.zones[0], id: 'other' }] } }, own] }
    storage.list.mockImplementation(async () => answer)
    productNow = { ...product, productId: '' }
    const studio = () => (
      <DesignStudio>
        <DesignFields show="all" />
      </DesignStudio>
    )
    const { rerender } = render(studio())
    await screen.findByLabelText('Name')
    productNow = product
    // The template for the product takes longer to arrive than the design.
    storage.list.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(answer), 60)))
    rerender(studio())
    await waitFor(() => expect(field('Name').value).toBe('ONE'))
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 120))))
    expect(field('Name').value).toBe('ONE')
  })

  it('leaves the studio alone when the address names another product’s design, or one that is gone', async () => {
    await saveOne()
    const [saved] = storage.of('designs')
    storage.records.set('pants', { ...saved, id: 'pants', data: { ...saved.data, productId: 'pants' } })
    for (const id of ['pants', 'gone']) {
      window.history.replaceState(null, '', `/products/jersey?design=${id}`)
      const { unmount } = await setup()
      await waitFor(() => expect(storage.get).toHaveBeenCalledWith(id))
      expect(field('Name').value).toBe('')
      unmount()
    }
  })

  it('renames, and gives back the automatic name when the name is cleared', async () => {
    await saveOne()
    accountPage()
    const rename = async (value: string) => {
      fireEvent.click(await screen.findByRole('button', { name: /^Rename/ }))
      fireEvent.change(screen.getByLabelText('Design name'), { target: { value } })
      await act(async () => press('Save name'))
    }
    await rename('Race day')
    expect(await screen.findByText('Race day')).toBeTruthy()
    await rename('')
    expect(await screen.findByText('Strike Shadow · ONE')).toBeTruthy()
    expect(storage.of('designs')[0].data['page']).toBe('/products/jersey')
  })

  it('opens every design on the page the store picked, and never on another site’s address from a record', async () => {
    await saveOne()
    const [saved] = storage.of('designs')
    storage.records.set(saved.id, { ...saved, data: { ...saved.data, page: '//elsewhere.example/x' } })
    const { unmount } = accountPage()
    await screen.findByText('Strike Shadow · ONE')
    expect(screen.queryByRole('link')).toBeNull()
    unmount()
    accountPage({ designHref: '/custom?from=account' })
    expect((await link(/^Open/)).getAttribute('href')).toBe(`/custom?from=account&design=${saved.id}`)
  })

  it('says so when a signed-in shopper has none, and shows nothing to one who is not', async () => {
    const { container } = accountPage()
    await act(async () => undefined)
    expect(container.textContent).toBe('')
    await act(async () => storage.signIn(true))
    expect(await screen.findByText('No saved designs yet.')).toBeTruthy()
  })

  it('keeps the product page’s list short: the rest are here, or on the page that lists them all', async () => {
    await saveOne()
    await saveOne('TWO')
    const { unmount } = await setup({}, {}, { limit: '1' })
    expect(await screen.findAllByRole('button', { name: 'Open' })).toHaveLength(1)
    press('See all my designs')
    expect(screen.getAllByRole('button', { name: 'Open' })).toHaveLength(2)
    unmount()
    await setup({}, {}, { limit: '1', href: '/account' })
    expect((await link(/See all my designs/)).getAttribute('href')).toBe('/account')
  })
})

describe('a saved design with changes (AGL-4351)', () => {
  const addLogo = async () => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await act(async () => void fireEvent.change(input, { target: { files: [Object.assign(new File(['<svg/>'], 'sponsor.svg', { type: 'image/svg+xml' }), { text: async () => '<svg/>' })] } }))
    await screen.findByText('sponsor.svg')
  }

  it('says so and offers to save them, until they are saved or put back', async () => {
    await setup()
    type('Name', 'ONE')
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    await act(async () => press('Save design'))
    expect(screen.queryByText(/Unsaved changes/)).toBeNull()
    type('Name', 'TWO')
    // Under the button, and on the design's own row.
    expect(screen.getAllByText(/Unsaved changes/)).toHaveLength(2)
    expect(names(storage.of('designs')[0])).toBe('ONE')
    type('Name', 'ONE')
    expect(screen.queryByText(/Unsaved changes/)).toBeNull()
    type('Name', 'TWO')
    await act(async () => press('Save changes'))
    expect(screen.getByRole('button', { name: 'Save design' })).toBeTruthy()
    expect(storage.of('designs')).toHaveLength(1)
    expect(names(storage.of('designs')[0])).toBe('TWO')
  })

  it('adds a logo without changing what is saved', async () => {
    await setup()
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    type('Name', 'TWO')
    await addLogo()
    expect(storage.of('designs')).toHaveLength(1)
    expect(names(storage.of('designs')[0])).toBe('ONE')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy()
  })

  it('is no saved design while its record only holds a logo', async () => {
    await setup()
    await addLogo()
    type('Name', 'ONE')
    expect(screen.getByRole('button', { name: 'Save design' })).toBeTruthy()
  })

  it('still says so after the shopper leaves and comes back', async () => {
    jest.useFakeTimers()
    const { unmount } = await setup({ autoSave: true })
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    type('Name', 'TWO')
    await act(async () => void (await jest.advanceTimersByTimeAsync(2500)))
    unmount()
    await setup({ autoSave: true }, { changesLabel: 'Update my kit', changesText: 'Not saved yet' })
    await waitFor(() => expect(field('Name').value).toBe('TWO'))
    expect(screen.getByRole('button', { name: 'Update my kit' })).toBeTruthy()
    expect(screen.getByText('Not saved yet')).toBeTruthy()
  })

  it('does not count a choice the product gained since', async () => {
    const { unmount } = await setup()
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    unmount()
    productNow = { ...product, options: { ...product.options, Collar: 'V' } as typeof product.options }
    await setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }))
    expect(screen.getByRole('button', { name: 'Save design' })).toBeTruthy()
  })
})

describe('deleting a saved design (AGL-4352)', () => {
  const gone = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /^Delete Strike/ }))
    await act(async () => press('Delete'))
  }

  it('asks first, then deletes it and clears it from the page', async () => {
    await setup()
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    fireEvent.click(await screen.findByRole('button', { name: /^Delete Strike/ }))
    expect(screen.getByText('Delete “Strike Shadow · ONE”?')).toBeTruthy()
    press('Keep it')
    expect(storage.of('designs')).toHaveLength(1)
    await gone()
    expect(storage.of('designs')).toHaveLength(0)
    expect(field('Name').value).toBe('')
    await waitFor(() => expect(screen.queryByText('My designs')).toBeNull())
  })

  it('leaves one in the cart where it is, off the list, and off it on the next visit', async () => {
    const { unmount } = await setup()
    type('Name', 'ONE')
    const ref = await add()
    await gone()
    expect(storage.records.get(ref)).toBeTruthy()
    expect(storage.remove).not.toHaveBeenCalledWith(ref)
    await waitFor(() => expect(screen.queryByText('My designs')).toBeNull())
    unmount()
    await setup()
    await act(async () => undefined)
    expect(screen.queryByText('My designs')).toBeNull()
  })

  it('keeps one list of what was taken off, for ordered designs too', async () => {
    await setup()
    for (const name of ['ONE', 'TWO']) {
      type('Name', name)
      const ref = await add()
      storage.records.set(ref, { ...(storage.records.get(ref) as Stored), locked: true })
      await gone()
      await waitFor(() => expect(screen.queryByText('My designs')).toBeNull())
    }
    expect(storage.of('designs')).toHaveLength(2)
    expect(storage.of('hidden')).toHaveLength(1)
    expect(storage.of('hidden')[0].data['designs']).toHaveLength(2)
  })

  it('works on the account page, and shows no button where the store turned it off', async () => {
    window.history.replaceState(null, '', '/products/jersey')
    const { unmount } = await setup()
    type('Name', 'ONE')
    await act(async () => press('Save design'))
    unmount()
    const page = (props: Record<string, unknown>) =>
      render(
        <SiteContext.Provider value={{ hostId: 'h1' }}>
          <MyDesigns {...props} />
        </SiteContext.Provider>,
      )
    const off = page({ allowDelete: false })
    await screen.findByText('Strike Shadow · ONE')
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull()
    off.unmount()
    page({ deleteLabel: 'Remove', deleteYesLabel: 'Yes, remove' })
    fireEvent.click(await screen.findByRole('button', { name: /^Remove Strike/ }))
    await act(async () => press('Yes, remove'))
    expect(storage.of('designs')).toHaveLength(0)
  })
})
