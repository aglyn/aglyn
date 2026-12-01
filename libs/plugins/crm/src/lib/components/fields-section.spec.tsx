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
 * THE FIELDS SECTION'S TABS (AGL-2661).
 *
 * What the tabs have to hold: the list asks the definitions hook for the
 * tab's object and nothing else, a field created on a tab is STAMPED with
 * that object, and the drawer's copy names it — so a company field can
 * never be filed as a contact field by a tab that forgot to say which.
 *
 * Since AGL-3335 each tab is the console's list table: paged, sorted by
 * Field, Key and Type, filtered by Type and Required, searched by name and
 * key — with the stored order still moved by the arrows, which wait while
 * any sort, filter or search is in force. The filters and the search are
 * asked of Firestore (AGL-3321): the read below answers the table's real
 * plan over the stored definitions, the way the query would.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { setDoc } from 'firebase/firestore'
import type { ReactNode } from 'react'
import { ContactsFieldsSection } from './fields-section'

const definitionsFor = jest.fn()
/** The tab's definitions as stored, with the fields the writers stamp. */
let mockStored: Array<Record<string, unknown>> = []
/** The last plan the table read with, or null when it read nothing. */
let mockPlan: { filters: unknown[] } | null = null

/** The org's stored picklist document; `null` reads as the standard values alone. */
let mockPicklistDoc: Record<string, unknown> | null = null
/** The org's stored Lead status document (AGL-3512); `null` reads as the standard values alone. */
let mockStatusDoc: Record<string, unknown> | null = null

// The org's picklists (AGL-3298, AGL-3510), each read from `mockPicklistDoc`.
jest.mock('../hooks/use-crm-picklist', () => {
  const { crmPicklistDefinition, effectiveCrmPicklist } = jest.requireActual(
    '@aglyn/aglyn/app-utils/crm',
  )
  return {
    useCrmPicklist: (id: string) => ({
      definition: crmPicklistDefinition(id),
      picklist: effectiveCrmPicklist(id, id === 'leadStatus' ? mockStatusDoc : mockPicklistDoc),
      stored: (id === 'leadStatus' ? mockStatusDoc : mockPicklistDoc) !== null,
      ready: true,
      fromCache: false,
    }),
  }
})

jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  // `doc(db, ...segments)` and `doc(collectionRef, id)` both land here; the
  // db handle is `{}` and contributes nothing, a ref contributes its path.
  doc: (...segments: unknown[]) => ({
    path: segments
      .map((segment) =>
        typeof segment === 'string' ? segment : String((segment as { path?: string }).path ?? ''),
      )
      .filter(Boolean)
      .join('/'),
  }),
  query: (collectionRef: unknown, ...constraints: Array<{ plan?: unknown }>) => ({
    collectionRef,
    plan: constraints.find((constraint) => constraint.plan)?.plan ?? null,
  }),
  limit: (count: number) => ({ limit: count }),
  setDoc: jest.fn(async () => undefined),
  serverTimestamp: () => 'server-time',
  updateDoc: jest.fn(async () => undefined),
  deleteDoc: jest.fn(async () => undefined),
  writeBatch: () => ({
    update: (ref: { path: string }, data: Record<string, unknown>) =>
      void batched.push({ path: ref.path, data }),
    commit: jest.fn(async () => undefined),
  }),
}))

/** Every update a reorder batched, by document path. */
let batched: Array<{ path: string; data: Record<string, unknown> }> = []

/*
 * The real grid, with its props kept so a case can sort, filter and search
 * the way the grid's own toolbar does: through the change handlers.
 */
let mockGrid: {
  rows: Array<{ key: string }>
  filterModel: { quickFilterValues?: unknown[] }
  onFilterModelChange: (model: {
    items: Array<Record<string, unknown>>
    quickFilterValues?: unknown[]
  }) => void
  onSortModelChange: (model: Array<{ field: string; sort: 'asc' | 'desc' }>) => void
}
jest.mock('@aglyn/shared-ui-jsx/components/list-table.component', () => {
  const actual = jest.requireActual('@aglyn/shared-ui-jsx/components/list-table.component')
  return {
    ...actual,
    ListTable: (props: typeof mockGrid) => {
      mockGrid = props
      return <actual.ListTable {...props} />
    },
  }
})
jest.mock('../hooks/use-crm-scope', () => ({
  useCrmScope: () => ({
    scope: ['orgs', 'org-1'],
    orgId: 'org-1',
    ready: true,
    createHostId: 'host-1',
  }),
}))
jest.mock('../hooks/use-contact-field-definitions', () => ({
  useContactFieldDefinitions: (orgId: string, object: string) => definitionsFor(orgId, object),
}))
jest.mock('@aglyn/tenant-feature-instance/hooks/use-list-query', () => ({
  listQueryConstraints: (plan: unknown) => [{ plan }],
}))
jest.mock('@aglyn/tenant-feature-instance/hooks/host-collection-queries', () => ({
  ceilingedWindow: (read: unknown[] | undefined, ceiling: number) => ({
    rows: (read ?? []).slice(0, ceiling),
    truncated: (read ?? []).length > ceiling,
  }),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  // The Fields table's filtered read (AGL-3335), answered over the stored
  // definitions by the list-query double's matcher.
  useFirestoreCollection: (factory: () => { plan: { filters: unknown[] } } | null) => {
    const { answerListQuery } = jest.requireActual(
      '@aglyn/tenant-feature-instance/testing/list-query-double',
    )
    const read = factory()
    mockPlan = read?.plan ?? null
    return read
      ? { data: answerListQuery(mockStored, read.plan), status: 'ready' }
      : { data: undefined, status: 'loading' }
  },
  // The maintenance recompute (AGL-2661) calls the route as the signed-in user.
  useUser: () => ({ data: null }),
  writeGuardedBySeed: async (_seed: unknown, write: () => Promise<void>) => {
    await write()
    return { ok: true }
  },
}))
// A move that changes records goes to `crm/picklist-values` (AGL-3577).
const mockAuthorizedFetch = jest.fn()
jest.mock('@aglyn/shared-util-http/authorized-token', () => ({
  authorizedFetch: (...args: unknown[]) => mockAuthorizedFetch(...args),
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({
    children,
    header,
    HeaderProps,
  }: {
    children: ReactNode
    header: ReactNode
    HeaderProps?: { action?: ReactNode }
  }) => (
    <section aria-label={String(header)}>
      {HeaderProps?.action}
      {children}
    </section>
  ),
  MdiIcon: () => null,
  SrOnly: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useConfirmationContext: () => ({ confirm: async () => undefined }),
}))
jest.mock('@aglyn/shared-ui-jsx/components/empty-state.component', () => {
  // The card's empty state, and the grid's no-rows overlay, which draws it too.
  const EmptyState = ({ label, action }: { label: string; action?: ReactNode }) => (
    <div>
      <p>{label}</p>
      {action}
    </div>
  )
  return { __esModule: true, default: EmptyState, EmptyStateComponent: EmptyState }
})
// The row menus as the keys they would offer, so a case can read them without opening one.
// Each menu's items are kept by its label too, so a case can press one.
type MockMenuItem = {
  key: string
  disabled?: boolean
  disabledReason?: string
  onClick?: () => void
}
const mockMenus: Record<string, MockMenuItem[]> = {}
jest.mock('@aglyn/shared-ui-jsx/components/row-actions-menu.component', () => ({
  __esModule: true,
  default: (props: { label: string; items: MockMenuItem[] }) => {
    mockMenus[props.label] = props.items
    return (
      <span data-row-actions={props.label} hidden>
        {props.items.map((item) => item.key).join(' ')}
      </span>
    )
  },
}))

const empty = { definitions: [], active: [], ready: true, fromCache: false }

beforeEach(() => {
  jest.clearAllMocks()
  definitionsFor.mockReturnValue(empty)
  batched = []
})

describe('the Fields section tabs (AGL-2661)', () => {
  it('opens on Contacts and asks the hook for that object alone', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    expect(screen.getByRole('tab', { name: 'Contacts' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: 'Companies' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Deals' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Leads' })).toBeTruthy()
    expect(definitionsFor).toHaveBeenLastCalledWith('org-1', 'contact')
    expect(screen.getByText('No custom contact fields yet')).toBeTruthy()
  })

  it('switches the list, the copy and the drawer to the picked object', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Companies' }))
    expect(definitionsFor).toHaveBeenLastCalledWith('org-1', 'company')
    expect(screen.getByText('No custom company fields yet')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'New field' })[0])
    expect(screen.getByText('New company field')).toBeTruthy()
    expect(screen.getByText(/saves into contact fields only/)).toBeTruthy()
  })

  it('stamps a field created on the Deals tab with object: deal', async () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Deals' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'New field' })[0])
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Tier' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create field' }))
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [ref, data] = (setDoc as jest.Mock).mock.calls[0]
    expect(ref.path).toMatch(/^orgs\/org-1\/contactFields\//)
    expect(data).toMatchObject({ key: 'tier', label: 'Tier', object: 'deal', hostId: 'host-1' })
  })

  /*
   * THE LEADS TAB (AGL-3272). A lead is a record of its own and was the
   * one CRM record an org could not describe in its own words; these two
   * hold the seam the other tabs hold — the hook is asked for `lead`
   * alone, and what is created is STAMPED `object: 'lead'` rather than
   * filed as a contact field by a tab that forgot to say which.
   */
  it('switches the list and the copy to leads', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    expect(definitionsFor).toHaveBeenLastCalledWith('org-1', 'lead')
    expect(screen.getByText('No custom lead fields yet')).toBeTruthy()
  })

  it('stamps a field created on the Leads tab with object: lead, and promises no import', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'New field' })[0])
    expect(screen.getByText('New lead field')).toBeTruthy()
    // The leads file carries the standard columns only, so the drawer must
    // not offer a CSV import that would silently drop the column.
    expect(screen.getByText(/filled on the record or over the API/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Budget' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create field' }))
    return waitFor(() => {
      expect(setDoc).toHaveBeenCalledTimes(1)
      const [, data] = (setDoc as jest.Mock).mock.calls[0]
      expect(data).toMatchObject({ key: 'budget', label: 'Budget', object: 'lead' })
    })
  })
})

/*
 * Lead source values (AGL-3298, AGL-3510) — Salesforce's Lead Source
 * picklist, kept on the Leads tab. The list is the org's (here the standard
 * values, which an org reads until it writes its own). Its leads keep each
 * value's group as their direction (AGL-3577), so an Add or a regroup goes
 * to the route that rewrites them with the list. A standard value is
 * marked, grouped, and cannot be deleted.
 */
describe('the lead source values on the Leads tab (AGL-3298, AGL-3510)', () => {
  it('lists the standard values only on the Leads tab, each marked Standard and grouped', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    expect(screen.queryByRole('table', { name: 'Lead source values' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    const table = screen.getByRole('table', { name: 'Lead source values' })
    for (const label of ['Web', 'Phone inquiry', 'Webinar', 'Trade show', 'Purchased list', 'Other']) {
      expect(table.textContent).toContain(label)
    }
    // Salesforce's twelve and Aglyn's eight (AGL-3519).
    expect(within(table).getAllByText('Standard')).toHaveLength(20)
    expect(within(table).getByRole('columnheader', { name: 'Group' })).toBeTruthy()
    expect(within(table).getByRole('combobox', { name: 'Group of Web' }).textContent).toBe('Inbound')
    expect(within(table).getByRole('combobox', { name: 'Group of Purchased list' }).textContent).toBe(
      'Outbound',
    )
    // One caption per card on the tab: Lead source's and Lead status's.
    expect(screen.getAllByText(/These are the standard values/)).toHaveLength(2)
  })

  it('offers no Delete on a standard value, and keeps Rename, Default and Deactivate', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    const actions = (label: string) =>
      document.querySelector(`[data-row-actions="${label}"]`)?.textContent
    expect(actions('Web')).toBe('rename default active')
    expect(actions('Other')).toBe('rename default active')
  })

  it('offers Delete on a value the org added, beside the standard ones it stored', () => {
    mockPicklistDoc = {
      values: [
        { id: 'web', label: 'Website', active: true, group: 'inbound' },
        { id: 'referral', label: 'Referral', active: true },
      ],
      defaultValueId: null,
    }
    try {
      render(<ContactsFieldsSection hostId="host-1" org={{}} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
      const table = screen.getByRole('table', { name: 'Lead source values' })
      const actions = (label: string) =>
        document.querySelector(`[data-row-actions="${label}"]`)?.textContent
      expect(actions('Referral')).toBe('rename default active delete')
      expect(actions('Website')).toBe('rename default active')
      // Twenty standard values, one of them relabeled, and the org's own.
      // Salesforce's twelve and Aglyn's eight (AGL-3519).
    expect(within(table).getAllByText('Standard')).toHaveLength(20)
      expect(within(table).getByRole('combobox', { name: 'Group of Referral' }).textContent).toBe(
        'None',
      )
      // Lead status still reads its standard values; Lead source does not.
      expect(screen.getAllByText(/These are the standard values/)).toHaveLength(1)
    } finally {
      mockPicklistDoc = null
    }
  })

  it('adds a value under the group picked through the route, since leads holding it take its group (AGL-3577)', async () => {
    mockAuthorizedFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, updated: { lead: 2, contact: 0, company: 0, deal: 0 } }),
    })
    try {
      render(<ContactsFieldsSection hostId="host-1" org={{}} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
      // The Lead source card's, the first of the tab's two.
      fireEvent.click(screen.getAllByRole('button', { name: 'Add value' })[0])
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), {
        target: { value: 'Podcast' },
      })
      fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Group' }))
      fireEvent.click(screen.getByRole('option', { name: 'Inbound' }))
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
      await waitFor(() => expect(mockAuthorizedFetch).toHaveBeenCalledTimes(1))
      const [, url, init] = mockAuthorizedFetch.mock.calls[0]
      expect(url).toBe('/api/crm/picklist-values')
      expect(JSON.parse(init.body)).toMatchObject({
        action: 'add',
        label: 'Podcast',
        group: 'inbound',
        picklistId: 'leadSource',
      })
      // The route writes the list; the card writes nothing itself.
      expect(setDoc).not.toHaveBeenCalled()
    } finally {
      mockAuthorizedFetch.mockReset()
    }
  })

  it('refuses a value the list already holds, in any case, and writes nothing', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add value' })[0])
    fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), {
      target: { value: 'trade SHOW' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText('“Trade show” is already in the list.')).toBeTruthy()
    expect(setDoc).not.toHaveBeenCalled()
  })
})

describe('the lead status values on the Leads tab (AGL-3512)', () => {
  it('lists one standard value per meaning, with a Means column', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    const table = screen.getByRole('table', { name: 'Lead status values' })
    expect(within(table).getByRole('columnheader', { name: 'Means' })).toBeTruthy()
    expect(within(table).getAllByText('Standard')).toHaveLength(5)
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((row) => row.querySelectorAll('td')[2]?.textContent)).toEqual([
      'New',
      'Nurturing',
      'Working',
      'Qualified',
      'Unqualified',
    ])
  })

  it('asks what an added value means, never offering Qualified, and stores the meaning', async () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add value' })[1])
    fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), {
      target: { value: 'Contacted' },
    })
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Means' }))
    const offered = screen.getAllByRole('option').map((option) => option.textContent)
    expect(offered).toEqual(['New', 'Nurturing', 'Working', 'Unqualified'])
    fireEvent.click(screen.getByRole('option', { name: 'Working' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [ref, written] = (setDoc as jest.Mock).mock.calls[0]
    expect(ref.path).toBe('orgs/org-1/crmPicklists/leadStatus')
    expect(written.values.at(-1)).toEqual({
      id: 'contacted',
      label: 'Contacted',
      active: true,
      meaning: 'working',
    })
  })

  it('moves a deleted value’s leads to one of the same meaning, never off', () => {
    mockStatusDoc = {
      values: [{ id: 'contacted', label: 'Contacted', active: true, meaning: 'working' }],
      defaultValueId: null,
    }
    try {
      render(<ContactsFieldsSection hostId="host-1" org={{}} />)
      fireEvent.click(screen.getByRole('tab', { name: 'Leads' }))
      const actions = document.querySelector('[data-row-actions="Contacted"]')?.textContent
      expect(actions).toBe('rename default active delete')
    } finally {
      mockStatusDoc = null
    }
  })
})

/*
 * THE TASKS TAB (AGL-3517). A task has standard picklists and no custom
 * fields: the tab reads no definitions, offers no New field, and draws
 * Status, Priority, Type and Subject — the semantic three with what each
 * value means, Subject as suggestions no task holds.
 */
describe('the Tasks tab (AGL-3517)', () => {
  it('draws the task picklists alone, each semantic one with what its values mean', () => {
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Tasks' }))
    expect(definitionsFor).toHaveBeenLastCalledWith(null, 'contact')
    expect(screen.queryByRole('button', { name: 'New field' })).toBeNull()
    expect(screen.queryByText(/No custom/)).toBeNull()
    for (const name of ['Status values', 'Priority values', 'Type values', 'Subject values']) {
      expect(screen.getByRole('table', { name })).toBeTruthy()
    }
    const status = screen.getByRole('table', { name: 'Status values' })
    expect(within(status).getByRole('columnheader', { name: 'Means' })).toBeTruthy()
    const means = within(status)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[2]?.textContent)
    expect(means).toEqual(['Open', 'Open', 'Open', 'Open', 'Completed'])
    const subject = screen.getByRole('table', { name: 'Subject values' })
    expect(within(subject).queryByRole('columnheader', { name: 'Means' })).toBeNull()
    expect(screen.getByText(/changes no task/)).toBeTruthy()
  })
})

/*
 * THE LIST TABLE (AGL-3335). Order is data — where a field appears on every
 * record and form — so it stays editable, and only while the table shows it.
 */
describe('the Fields list table (AGL-3335)', () => {
  const field = (key: string, label: string, order: number, extra: Record<string, unknown> = {}) => ({
    $id: `f-${key}`,
    key,
    label,
    type: 'text',
    order,
    required: false,
    retiredAt: null,
    ...extra,
  })
  const TWELVE = [
    field('plan_interest', 'Plan interest', 0, { type: 'select', options: ['Starter', 'Pro'] }),
    field('tier', 'Tier', 1, { required: true }),
    ...Array.from({ length: 10 }, (_, index) => field(`extra_${index}`, `Extra ${index}`, index + 2, {
      type: index % 2 ? 'number' : 'date',
    })),
  ]
  const withFields = (definitions: Array<Record<string, unknown>>) => {
    const { crmFieldListFields } = jest.requireActual('@aglyn/aglyn/app-utils/crm')
    mockStored = definitions.map((definition) => ({ ...definition, ...crmFieldListFields(definition) }))
    definitionsFor.mockReturnValue({ definitions, active: definitions, ready: true, fromCache: false })
  }
  /** A row's Move up or Move down, read from its ⋮ menu. */
  const arrow = (name: string) => {
    const [, label, direction] = /^Move (.+) (up|down)$/.exec(name) as RegExpExecArray
    const item = mockMenus[label]?.find((entry) => entry.key === `move-${direction}`)
    if (!item) throw new Error(`No ${name} in the row's menu`)
    return { ...item, disabled: Boolean(item.disabled) }
  }

  jest.setTimeout(30_000)

  it('draws each field with its key, type and choices, and pages past ten', () => {
    withFields(TWELVE)
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    expect(screen.getByText('plan_interest')).toBeTruthy()
    expect(screen.getByText('Choice · 2 choices')).toBeTruthy()
    // The eleventh and twelfth fields are on the next page.
    expect(screen.queryByText('Extra 9')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }))
    expect(screen.getByText('Extra 9')).toBeTruthy()
    expect(screen.queryByText('plan_interest')).toBeNull()
  })

  it('finds plan_interest by searching "plan", and holds the arrows while it does', () => {
    withFields(TWELVE)
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    expect(arrow('Move Tier up').disabled).toBe(false)
    // Nothing narrows the tab yet, so nothing is read beyond the shared definitions.
    expect(mockPlan).toBeNull()
    act(() => mockGrid.onFilterModelChange({ items: [], quickFilterValues: ['plan'] }))
    expect(mockGrid.rows.map((row) => row.key)).toEqual(['plan_interest'])
    // The search is the query's: the tab, and the word's prefix among the tokens.
    expect(mockPlan?.filters).toEqual([
      { path: 'object', op: '==', value: 'contact' },
      { path: 'searchTokens', op: 'array-contains', value: 'plan' },
    ])
    expect(arrow('Move Plan interest down').disabled).toBe(true)
    expect(arrow('Move Plan interest down').disabledReason).toBe(
      'Clear sorting and filters to reorder',
    )
  })

  /**
   * The first press is never refused for a late server (AGL-4047): the order
   * arrows are held while the definitions read is the cache's, with the
   * reason beside them, rather than pressed into a wait that can end refused.
   */
  it('holds the arrows, with the reason, while the definitions are unconfirmed', () => {
    withFields(TWELVE)
    definitionsFor.mockReturnValue({ definitions: TWELVE, active: TWELVE, ready: true, fromCache: true })
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    expect(arrow('Move Tier up').disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('Checking your field order with the server…')
  })

  it('filters by Type and by Required, on the query', () => {
    withFields(TWELVE)
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    act(() =>
      mockGrid.onFilterModelChange({
        items: [{ id: 'panel', field: 'type', operator: 'is', value: 'number' }],
      }),
    )
    expect(mockGrid.rows).toHaveLength(5)
    act(() =>
      mockGrid.onFilterModelChange({
        items: [{ id: 'panel', field: 'required', operator: 'is', value: 'true' }],
      }),
    )
    // Filtering one column and then another is both: no number is required.
    expect(mockGrid.rows).toHaveLength(0)
    expect(mockPlan?.filters).toEqual([
      { path: 'object', op: '==', value: 'contact' },
      { path: 'type', op: '==', value: 'number' },
      { path: 'required', op: '==', value: true },
    ])
  })

  it('disables reorder while sorted by Type, and clearing the sort brings it back', () => {
    withFields(TWELVE)
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    act(() => mockGrid.onSortModelChange([{ field: 'type', sort: 'asc' }]))
    // Choice sorts first, so the choice field leads the page.
    expect(arrow('Move Plan interest down').disabled).toBe(true)
    // A held move says why, ahead of its being first.
    expect(arrow('Move Plan interest up').disabledReason).toBe('Clear sorting and filters to reorder')
    act(() => mockGrid.onSortModelChange([]))
    expect(arrow('Move Plan interest down').disabled).toBe(false)
    expect(arrow('Move Tier up').disabled).toBe(false)
    expect(arrow('Move Tier up').disabledReason).toBeUndefined()
  })

  it('still writes the stored order when a field is moved', async () => {
    withFields(TWELVE.slice(0, 3))
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    act(() => arrow('Move Tier up').onClick?.())
    await waitFor(() => expect(batched).toHaveLength(2))
    expect(batched).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'orgs/org-1/contactFields/f-tier', data: expect.objectContaining({ order: 0 }) }),
        expect.objectContaining({
          path: 'orgs/org-1/contactFields/f-plan_interest',
          data: expect.objectContaining({ order: 1 }),
        }),
      ]),
    )
  })

  it('opens a field’s drawer on a row click, and keeps every action in one ⋮ menu', () => {
    withFields(TWELVE.slice(0, 3))
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    // No inline move buttons: Move up and Move down sit in the menu.
    expect(screen.queryByRole('button', { name: 'Move Tier up' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Move Tier down' })).toBeNull()
    expect(document.querySelectorAll('[data-row-actions]').length).toBeGreaterThanOrEqual(3)
    expect(mockMenus['Tier'].map((item) => item.key)).toEqual([
      'edit',
      'move-up',
      'move-down',
      'retire',
    ])
    expect(arrow('Move Plan interest up').disabledReason).toBe('Already first')
    fireEvent.click(screen.getByText('tier'))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('keeps the header actions and the note on what is not counted', () => {
    withFields(TWELVE.slice(0, 2))
    render(<ContactsFieldsSection hostId="host-1" org={{}} />)
    const card = screen.getByRole('region', { name: 'Fields' })
    expect(within(card).getByRole('button', { name: 'Recompute next activity' })).toBeTruthy()
    expect(within(card).getAllByRole('button', { name: 'New field' }).length).toBeGreaterThan(0)
    expect(screen.getByText(/is not counted/)).toBeTruthy()
  })
})
