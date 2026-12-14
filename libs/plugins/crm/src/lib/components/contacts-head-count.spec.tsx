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
 * The Contacts audience head-count is a SERVER AGGREGATE, not the length of
 * a capped listener (AGL-1706).
 *
 * Found while fixing AGL-1662 on this same alert. The list query is
 * `limit(1000)` — correctly, nobody needs 40,000 rows streamed into a table
 * — and `contacts.length` was then handed to `checkContactQuota` as the
 * org's audience. That number saturates at 1,000, which is *exactly*
 * `starter`'s included band, so `overageContacts = max(0, used − included)`
 * was 0 on every stock paid plan and the overage alert could not render at
 * all. Free (band 100, no rate) fell into the `!allowed` branch instead, so
 * no plan reached it.
 *
 * The dead alert is the smaller half. The same capped number fed the
 * toolbar readout, so an org with 40,000 contacts on Pro read
 * "1,000 contacts · 10,000 included" — the page whose job is telling a
 * customer where they sit in their band telling them they have room they do
 * not have — while `billing-usage.component.tsx`, reading the same
 * collection with `getCountFromServer`, showed 40,000 against 10,000. Two
 * surfaces, one org, two answers.
 *
 * Three contracts:
 *
 *  1. THE COUNT COMES FROM THE AGGREGATE. The rendered head-count and the
 *     quota input are the server's count, not the row count. This is the
 *     assertion that was red before the fix: with a saturated listener the
 *     toolbar read 1,000 and the alert did not exist.
 *  2. THE LIST KEEPS ITS CAP. The head-count and the row list are different
 *     questions; fixing the first must not start streaming the second. The
 *     `limit(1000)` stays on the list query.
 *  3. AN UNANSWERED AGGREGATE DOES NOT ANSWER THE QUESTION. Pending or
 *     denied, the count falls back to the listener length — a lower bound,
 *     and this page's prior behaviour — never to 0. `checkContactQuota`
 *     answers from whatever it is handed, and a defaulted 0 would clear the
 *     free plan's hard-band warning on an org that is over it.
 *
 * The counting RULE is untouched: `checkContactQuota` and the usage cron
 * that bills from it are the same as before. Only this page's INPUT stopped
 * being a saturated one.
 *
 * NO STRIPE PATH IS EXERCISED and no production data is read.
 */

import { render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { lastListQueryPlan } from '@aglyn/tenant-feature-instance/testing/list-query-double'
import CrmConsolePage from './crm-console-page'
import { CRM_CONSOLE_SECTIONS } from './crm-console-sections'

/**
 * Stock `pro`, no per-org entitlement override — the whole point being that
 * the alert must be reachable WITHOUT one. `PLAN_ENTITLEMENTS.pro`
 * carries `contactsPerHost: 10000` and `PLAN_PRICING.pro`
 * `extraContactsUsdPer1k: 0.75`. Real `checkContactQuota`, real
 * `resolveOrgEntitlements` — only the counts are staged.
 */
const ORG = { $id: 'org-1', plan: 'pro' } as any

/** What the server says the org actually has. */
const SERVER_COUNT = 40_000
/** The rows the fixture org holds — far more than one page of the list. */
const LISTENER_ROWS = 1_000

const contactDocs = Array.from({ length: LISTENER_ROWS }, (_, index) => ({
  $id: `con-${index}`,
  email: `person-${index}@example.test`,
  name: `Person ${index}`,
  sources: ['form'],
  interactions: [],
  tags: [],
  notes: '',
}))
const collections: Record<string, Array<Record<string, unknown>>> = {
  contacts: contactDocs,
  contactSegments: [],
}

/** Mutable so a spec can choose how the aggregate read resolves. */
const aggregate: { count: number | null } = { count: SERVER_COUNT }

/**
 * STABLE references, because the real hooks hand out stable ones and the
 * aggregate effect keys off them: `useOrgDataScope` memoises its scope tuple
 * on `[orgId, loaded]` precisely so a query dependency does not change
 * identity per render (`use-host-org-id.ts`), and `useFirestore` returns the
 * provider's instance.
 *
 * A fresh `{}` and a fresh `['orgs','org-1']` per render — which is what these
 * doubles used to return — re-fired `useEffect(…, [firestore, dataScope])` on
 * EVERY render. The aggregate read then happened once per render instead of
 * once per mount, so "reads the count ONCE" was really measuring how many
 * renders had landed before the assertion ran: 1 on a fast machine, 2 on a
 * loaded one. The double read was an artefact of these doubles alone; the
 * page itself never had it.
 */
const FIRESTORE = {}
const DATA_SCOPE = { scope: ['orgs', 'org-1'] as const }

// The recent-activity feed under the list (AGL-2600) opens a listener of
// its own and reads hooks the wholesale mock below does not provide. It is
// not what this file asserts, so it is drawn away.
jest.mock('./recent-activity-feed', () => ({
  __esModule: true,
  default: () => null,
  RecentActivityFeed: () => null,
}))
// The list's query (AGL-3321), planned for real and answered from the
// fixture rows by the list-query double — every row visible and dated.
jest.mock('@aglyn/tenant-feature-instance/hooks/use-list-query', () =>
  jest
    .requireActual('@aglyn/tenant-feature-instance/testing/list-query-double')
    .listQueryModule(() =>
      (collections.contacts ?? []).map((row: Record<string, unknown>) => ({
        visibleTo: ['org'],
        updatedAt: new Date(0),
        ...row,
      })),
      jest.requireActual('@aglyn/tenant-feature-instance/hooks/use-list-query'),
    ),
)
jest.mock('@aglyn/tenant-feature-instance', () => ({
  /*
   * The real translator, not a stub. It is a pure function of the shared
   * declaration, and returning `undefined` here made every render throw —
   * a mock that omits a barrel export does not fail as "missing", it fails
   * as the component being broken.
   */
  listFilterConstraints: jest.requireActual(
    '@aglyn/tenant-feature-instance',
  ).listFilterConstraints,
  // The plan the views split the clauses with (AGL-2617) — real, for the
  // same reason.
  listFilterPlan: jest.requireActual('@aglyn/tenant-feature-instance')
    .listFilterPlan,
  // The reader's reach, for the views control's "may edit" — org-wide here.
  useScopeTokens: () => ({ tokens: ['org'], orgWide: true, loaded: true }),
  useFirestore: () => FIRESTORE,
  useOrgDataScope: () => DATA_SCOPE,
  // The site's campaigns, which fill the picker in the contact profile panel.
  useSiteContainerOptions: () => ({ options: [], truncated: false, ready: true }),
  useOrgContainerOptions: () => ({ options: [], truncated: false, ready: true }),
  useFirestoreCollection: (build: () => unknown) => ({
    data: collections[build() as string] ?? [],
    status: 'success',
    fromCache: false,
  }),
  // `hosts/{id}/counters/contactsDropped` — zero, so the dropped-visitor
  // alert never stands in for the one under test.
  useFirestoreDoc: () => ({
    data: { total: 0 },
    status: 'success',
    fromCache: false,
  }),
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance')
    .writeGuardedBySeed,
  // The signed-in reader, for the "Assigned to me" toggle; nobody here owns
  // anything, so it narrows nothing.
  useUser: () => ({ data: { uid: 'user-1' } }),
  useHostActivityLogger: () => jest.fn(),
}))

const limitSpy = jest.fn((value: number) => value)
/*
 * One aggregate per COUNTED collection (AGL-2611): the contacts answer is
 * the staged head-count, and the two the records band added — companies
 * and deals — answer zero, so every figure below is still the contacts
 * figure this file was written around. A fake that answered every path
 * with the head-count would triple the band's input and move every pin.
 */
const countSpy = jest.fn(async (path: string) => {
  if (aggregate.count == null) {
    throw Object.assign(new Error('denied'), { code: 'permission-denied' })
  }
  return {
    data: () => ({ count: path === 'contacts' ? aggregate.count : 0 }),
    path,
  } as any
})

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, ...segments: string[]) =>
    segments[segments.length - 1],
  // A query with a clause is the band's sample count (AGL-4285): none here.
  query: (name: string, ...clauses: unknown[]) => (clauses.length ? `${name}?samples` : name),
  limit: (value: number) => limitSpy(value),
  doc: () => ({}),
  getCountFromServer: (path: string) => countSpy(path),
  addDoc: jest.fn().mockResolvedValue(undefined),
  deleteDoc: jest.fn().mockResolvedValue(undefined),
  updateDoc: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  AppLink: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
  useConfirmationContext: () => ({
    confirm: jest.fn().mockResolvedValue(undefined),
  }),
}))

// Only the section the URL names renders (AGL-2595): the rail's own chrome is
// drawn away and the section body passed through, so what the assertions read
// is the people list the v1 page was.
jest.mock('@aglyn/shared-ui-next', () => ({
  HubSections: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

// A row is a link to the record page (AGL-2596); nothing here follows one.
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  // The list reads its own address for a seeded filter (AGL-2612); none here.
  useSearchParams: () => new URLSearchParams(),
  // The Free workspace's suite notice links to the plans by org (AGL-2788).
  useParams: () => ({ orgSlug: 'acme', host: 'shop' }),
}))

const BASE_PATH = '/acme/hosts/shop/contacts'

/** The people section, as the shell mounts it: the resolved rail and the URL's section. */
const hubProps = {
  basePath: BASE_PATH,
  sections: CRM_CONSOLE_SECTIONS.map((section) => ({
    id: section.id,
    label: section.label,
    href: `${BASE_PATH}/${section.id}`,
    visible: true,
  })),
  section: 'contacts',
  segments: ['contacts'],
}

beforeEach(() => {
  jest.clearAllMocks()
  aggregate.count = SERVER_COUNT
})

/** The org whose flag is ON, so the alert quotes the figure (AGL-1662). */
const mount = (org: any = ORG) =>
  render(
    <CrmConsolePage
      hostId="host-1"
      entitled
      org={org}
      releaseFlag={{ released: true, ready: true }}
      {...hubProps}
    />,
  )

describe('the Contacts head-count is a server aggregate (AGL-1706)', () => {
  it('reads the org audience, not the capped row list', async () => {
    mount()

    // Before the fix this read "1,000 contacts · 10,000 included" — the
    // listener cap, presented as the org's audience.
    // The band is the records band (AGL-2611): the readout keeps the people
    // count and names the band's own figure beside it.
    await waitFor(() =>
      expect(
        screen.queryByText(/40,000 contacts · 40,000 of 10,000 CRM records/),
      ).not.toBeNull(),
    )
    expect(screen.queryByText(/1,000 contacts ·/)).toBeNull()
  })

  it('makes the stock-plan overage alert reachable at all', async () => {
    mount()

    // 40,000 − 10,000 = 30,000 over, at $0.75/1,000 = $22.50. Unreachable
    // before the fix: `used` saturated at 1,000, below every paid band, so
    // `overageContacts` was 0 and this alert had no way to render on a plan
    // without a per-org `contactsPerHost` override.
    const alert = await screen.findByText(
      /30,000 CRM records over your plan's included 10,000/,
    )
    expect(alert.textContent).toContain('metered at $0.75/1,000 per month')
    // The figure, and the basis it is a figure ON (AGL-2399). This count is
    // live while the invoice charges the last reading before the month closes,
    // so the total is a projection — the assertion carries the qualifier so
    // dropping it back to a flat "this month" reds here rather than shipping a
    // settled-sounding claim about an unsettled month.
    expect(alert.textContent).toContain(
      '≈$22.50 if your list ends the month at this size',
    )
  })

  it('reads each counted collection ONCE — contacts, companies, deals — and its samples once', async () => {
    mount()

    await waitFor(() => expect(countSpy).toHaveBeenCalledTimes(6))
    // One aggregate per counted collection per mount is the whole cost of
    // this fix, widened to the records band (AGL-2611), plus one for the
    // samples a new site holds (AGL-4285), which never use the band; a read
    // per render would be a different bug wearing this one's fix.
    for (const name of ['contacts', 'companies', 'deals']) {
      expect(countSpy).toHaveBeenCalledWith(name)
      expect(countSpy).toHaveBeenCalledWith(`${name}?samples`)
    }
    expect(countSpy).toHaveBeenCalledTimes(6)
  })

  it('reads the list a page at a time — never the collection', () => {
    mount()

    // The rows are one page of the list's query (AGL-3321). Fixing the
    // head-count must not turn this table into a 40,000-row stream; that the
    // two questions have two answers is the point.
    expect(lastListQueryPlan()?.orderBy).toMatchObject({ path: 'updatedAt', direction: 'desc' })
    expect(limitSpy).not.toHaveBeenCalledWith(LISTENER_ROWS)
  })

  it('falls back to the rows it holds, never to zero, when the read fails', async () => {
    aggregate.count = null
    mount({ $id: 'org-1', plan: 'free' })

    await waitFor(() => expect(countSpy).toHaveBeenCalled())
    // The readout shows what is known — the page of rows the list holds
    // (AGL-3321) — rather than nothing. It can only understate.
    expect(screen.queryByText(/^10 contacts · /)).not.toBeNull()
  })
})
