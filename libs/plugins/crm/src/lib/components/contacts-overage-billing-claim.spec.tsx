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
 * The Contacts page's own overage alert quotes what the invoice will carry
 * (AGL-1662) — the surface `db5ecdf2b` fixed on the console billing page.
 *
 * AGL-1604 stopped the usage cron putting `contactsOverageUsd` into
 * `billedCents` while `release_crm` is off for the org. This alert kept
 * quoting "(≈$0.05 this month)" with no flag check.
 *
 * The gap is narrower than the billing page's and staff-only, which is the
 * whole reason it exists: the shell's `FeatureGate` admits a viewer on
 * `visible` (`released || isStaff`), so with the flag off the ONLY person who
 * reaches this page is staff — previewing an org the cron is deliberately not
 * billing. Support then reads the figure back to the customer, and the two
 * surfaces disagree about the same org's money.
 *
 * Four contracts:
 *
 *  1. WITHHELD MEANS WITHHELD — the dollar total goes, and so does the
 *     upgrade nudge that is premised on it. The head-count stays: it is real,
 *     it is what ingestion captured, and it is not a claim about money.
 *  2. THE WORDING MATCHES the billing page's (`db5ecdf2b`), which is itself
 *     `billing-and-plans/overview.md` as `1a2aed5cb` published it: the page
 *     is unavailable, paid overage is not billed while it is, the rate
 *     applies once it opens.
 *  3. BOTH DIRECTIONS — an org whose flag resolves ON is billed and is told
 *     the figure. A blanket suppression fails that case as loudly as the
 *     unfixed code fails the withheld one.
 *  4. A LOADING DEFAULT IS NOT A BILLING CLAIM — until the verdict settles
 *     there is no alert, and a caller that supplies no verdict at all gets
 *     the same silence rather than the charge.
 *
 * The verdict arrives as a prop because the release-flag hooks live in
 * `scope:app` and this plugin is `scope:lib`. The shell resolves it from
 * `released` — never `visible` — so what is asserted here is the same
 * expression `report-usage` bills from, one hop away.
 *
 * NO STRIPE PATH IS EXERCISED — nothing here reaches a metering route;
 * localhost carries the LIVE key.
 */

import { render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import CrmConsolePage from './crm-console-page'
import { CRM_CONSOLE_SECTIONS } from './crm-console-sections'

/**
 * Starter carries `extraContactsUsdPer1k: 1`, and the per-org entitlement
 * override sets the included band small enough that a 60-row fixture clears
 * it. Real `checkContactQuota`, real `resolveOrgEntitlements` — only the
 * count is staged.
 *
 * 60 − 10 = 50 over, at $1/1,000 = $0.05.
 */
const ORG = {
  $id: 'org-1',
  plan: 'starter',
  entitlements: { contactsPerHost: 10 },
} as any
const OVERAGE_LEAD = "50 CRM records over your plan's included 10"
/** The figure that must not appear while the flag is off. */
const ESTIMATE = '0.05'

const contactDocs = Array.from({ length: 60 }, (_, index) => ({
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
  useFirestore: () => ({}),
  useOrgDataScope: () => ({ scope: ['orgs', 'org-1'] }),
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

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, ...segments: string[]) =>
    segments[segments.length - 1],
  // A query with a clause is the band's sample count (AGL-4285): none here.
  query: (name: string, ...clauses: unknown[]) => (clauses.length ? `${name}?samples` : name),
  limit: () => undefined,
  doc: () => ({}),
  // The audience head-count is a server aggregate now (AGL-1706). Answering
  // it with the fixture's own length keeps this spec's arithmetic (60 − 10 =
  // 50 over, at $1/1,000 = $0.05) true once the read resolves; the list
  // itself reads one page (AGL-3321), so the pending fallback understates.
  // Companies and deals count nothing, so the records band is the people.
  getCountFromServer: jest.fn(async (name: string) => ({
    data: () => ({ count: name === 'contacts' ? contactDocs.length : 0 }),
  })),
  addDoc: jest.fn().mockResolvedValue(undefined),
  deleteDoc: jest.fn().mockResolvedValue(undefined),
  updateDoc: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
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

const mount = (releaseFlag?: { released: boolean; ready: boolean }) =>
  render(
    <CrmConsolePage
      hostId="host-1"
      entitled
      org={ORG}
      {...(releaseFlag ? { releaseFlag } : {})}
      {...hubProps}
    />,
  )

/** The overage alert, found by the head-count it always leads with. */
const alertText = (): string =>
  screen.queryByText(new RegExp(OVERAGE_LEAD))?.textContent ?? ''

describe('the Contacts overage alert follows what is billed (AGL-1662)', () => {
  it('withholds the dollar figure while `release_crm` is off', async () => {
    mount({ released: false, ready: true })

    await waitFor(() => expect(alertText()).toContain(OVERAGE_LEAD))
    const text = alertText()
    // The head-count is real, so it stays.
    expect(text).toContain(OVERAGE_LEAD)
    // The total, the rate-as-a-charge, and the upgrade nudge premised on it
    // all go — no invoice will carry any of them.
    expect(text).not.toContain(ESTIMATE)
    expect(text).not.toContain('this month')
    expect(text).not.toContain('metered at')
    expect(text).not.toContain('Upgrade in Billing')
    // The billing page's exact sentences (`db5ecdf2b` / `1a2aed5cb`).
    expect(text).toContain('not billed while the CRM is unavailable')
    expect(text).toContain('$1/1,000 rate applies once Contacts opens')
  })

  it('quotes the figure for an org whose flag resolves ON', async () => {
    // Billed by the cron, so this page says so — a blanket suppression of the
    // alert fails here.
    mount({ released: true, ready: true })

    await waitFor(() => expect(alertText()).toContain(OVERAGE_LEAD))
    const text = alertText()
    // The basis rides along with the figure (AGL-2399). The count above is a
    // LIVE head count and the invoice charges the last reading before the month
    // closes, so the dollar total is a projection — "this month" alone asserted
    // a settled charge on the 3rd, which is the claim this suite exists to keep
    // honest in the other direction.
    expect(text).toContain(
      `metered at $1/1,000 per month (≈$${ESTIMATE} if your list ends the month at this size)`,
    )
    expect(text).toContain('Upgrade in Billing for a larger included audience')
    expect(text).not.toContain('not billed')
  })

  it('makes no claim at all before the flag verdict settles', () => {
    // The registry default is no org's verdict, so an ungated alert could
    // assert either wording here before the org's own value arrives.
    mount({ released: false, ready: false })

    expect(screen.queryByText(new RegExp(OVERAGE_LEAD))).toBeNull()
  })

  it('makes no claim for a caller that resolved no verdict', () => {
    mount()

    expect(screen.queryByText(new RegExp(OVERAGE_LEAD))).toBeNull()
  })
})
