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
 * ONE table footer, and no call site may re-decide it (AGL-2501).
 *
 * Left to themselves the lists disagree: layouts page 5 at a time, components
 * and templates 10, the team list 10, the screens tree 25, with the size menu
 * labeled three different ways. Nothing is wrong with any single one — they
 * are written at different times and each picks its own numbers, which is what
 * a shared control looks like when nothing holds it together.
 *
 * A constant alone would not hold it: the next list added to the console can
 * type `[5, 10, 15]` and nothing objects. So this reads the SOURCE of every
 * footer in the console and fails on a literal, which is the only version of
 * this guard that survives the next list.
 *
 * Two page families are covered because the console has two — MUI X
 * `DataGrid` (`pageSizeOptions`) and a hand-rolled `TablePagination`
 * (`rowsPerPageOptions`) — and the whole point is that a reader cannot tell
 * which one they are standing in.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LIST_QUERY_ID_PATH } from '@aglyn/shared-ui-jsx/const/list-query-plan'
import {
  ARTIFACT_LIST_ORDER,
  COMPONENT_LIST_QUERY,
  LAYOUT_LIST_QUERY,
  TEMPLATE_LIST_QUERY,
} from '../utils/artifact-list-queries'
import {
  TABLE_PAGE_SIZE_DEFAULT,
  TABLE_PAGE_SIZE_OPTIONS,
  TABLE_ROWS_PER_PAGE_LABEL,
} from '../constants/shared'

const REPO = join(__dirname, '..', '..', '..')
const read = (path: string) => readFileSync(join(REPO, path), 'utf8')

/** Every file that renders a paginated footer from the primitives. */
const FOOTERS: Array<[string, string]> = [
  // The grid family: layouts, components and templates all render through it.
  [
    'the shared list table',
    'libs/shared/ui/jsx/src/lib/components/list-table.component.tsx',
  ],
  // The bespoke family.
  ['screens tree', 'apps/console/components/screens-hierarchy-table.component.tsx'],
  // The team list joined the grid family (AGL-3317): the shared list table
  // above draws its footer.
  // The shared footer itself — every cursor and window feed renders through
  // it, so it is the one that must not re-decide the options or the label.
  [
    'shared list pagination',
    'libs/shared/ui/jsx/src/lib/components/list-pagination.component.tsx',
  ],
]

/**
 * Lists that had NO footer at all — a bare Previous/Next pair, or a "Load
 * more" that only ever grew — and now render the shared one.
 *
 * Two of the console's four pagination grammars offered no way to change the
 * page size, and the activity feeds were both of them: a reader could page
 * through an audit log ten rows at a time and had no control saying so.
 */
const SHARED_FOOTER: Array<[string, string]> = [
  ['org activity', 'apps/console/components/org-activity-card.component.tsx'],
  ['site activity', 'apps/console/components/host-activity-table.component.tsx'],
  // The shared activity/audit table, which is where the actor feed's footer
  // now lives — two audit tables stacked on the staff user page were two
  // implementations, and adding a footer to the hand-rolled one would have
  // made them similar rather than the same.
  ['activity table', 'apps/console/components/activity-table.component.tsx'],
  // The feed's grid and its pager are one component now (AGL-3045); the page
  // hands it a page of rows and the cursor that turns it.
  ['notifications', 'apps/console/components/notifications-table.component.tsx'],
  /*
   * The staff audit log, which kept a "Load older" of its own — a fifth
   * grammar that escaped both walks below, because it is a page rather than
   * a component and because its button did not say "Load more". It grew a
   * 200-row window 200 rows at a time and could only ever go forward.
   */
  ['audit log', 'apps/console/app/(app)/admin/audit/page.tsx'],
  ['staff lists', 'apps/console/components/staff-list-pagination.component.tsx'],
  ['site collaborators', 'apps/console/components/host-members-card.component.tsx'],
  ['site accounts', 'apps/console/components/site-accounts-card.component.tsx'],
  // A collection's entries, which left the bespoke family for the console's
  // grid when the table gained sorting and filtering (AGL-2853). Its window
  // lives in the content scope; this is the page that draws the footer.
  [
    'content entries',
    'apps/console/components/content/collection-entries-page.component.tsx',
  ],
  // The console's OWN artifact lists. The sweep that converted the plugin
  // cards never walked `apps/console`, so these three carried the same defect
  // one directory over from the guard that was supposed to cover it.
  [
    'site layouts',
    'apps/console/app/(app)/[orgSlug]/hosts/[host]/layouts/page.tsx',
  ],
  [
    'reusable components',
    'apps/console/components/host-components-card.component.tsx',
  ],
  [
    'per-page traffic',
    'apps/console/components/analytics/pages-traffic-table.component.tsx',
  ],
  // Plugin console cards are lists too, and were the worst of the four
  // grammars: a big read sliced small, with no control at all.
  ...(
    [
      'gift-cards-card',
      'host-coupons-card',
      'member-posts-card',
      'reservations-card',
      'reviews-moderation-card',
    ].map((name) => [
      `commerce ${name}`,
      `libs/plugins/commerce/src/lib/components/console/${name}.component.tsx`,
    ]) as Array<[string, string]>
  ),
  // Three card GRIDS and a bare table, all of which rendered their whole
  // window in one wall with no control over it at all. A grid is still a
  // list: the reader's question — how much of this am I looking at, and is
  // there more — is the same one, and it was unanswerable on all four.
  [
    'marketplace browse',
    'libs/plugins/marketplace/src/lib/components/marketplace-browse.component.tsx',
  ],
  [
    'templates gallery',
    'apps/console/components/templates/template-gallery-dialog.component.tsx',
  ],
  // The gallery's marketplace shelf, drawn by the marketplace in the
  // gallery's `templateGallery` zone since AGL-3080.
  [
    'templates gallery marketplace shelf',
    'libs/plugins/marketplace/src/lib/components/template-gallery-shelf.component.tsx',
  ],
  [
    'datasets records',
    'libs/plugins/data/src/lib/components/host-datasets-card.component.tsx',
  ],
  /*
   * The two workspace pickers, which shared a "Load more workspaces" button —
   * the last bespoke grower in the console outside the two documented grids.
   * They page a SLICE of the membership window rather than re-keying it: that
   * window is app-wide (it resolves which workspace the console is in), so
   * `useWorkspacePage` grows it when a reader walks to its end instead of
   * asking the picker to own it.
   */
  [
    'workspace picker',
    'apps/console/app/(app)/(home)/page.tsx',
  ],
  [
    'billing workspace picker',
    'apps/console/app/(app)/billing/page.tsx',
  ],
  /*
   * The CRM's activity histories (AGL-3334): a record's Activity card and
   * the contacts landing's Recent activity feed, which share the list, and
   * the contact's Timeline. Each pages a SLICE of its listener's window —
   * the timeline merges sources that share no cursor, so only the merged
   * stream can be turned — and widens the window when a page is turned past
   * it, the way the workspace pickers grow theirs.
   */
  ['CRM activity list', 'libs/plugins/crm/src/lib/components/activity-list.tsx'],
  ['CRM contact timeline', 'libs/plugins/crm/src/lib/components/contact-timeline-card.tsx'],
]

/**
 * The two lists that keep "Load more", and why.
 *
 * Neither is a table. The DAM is a thumbnail grid read down a page at a
 * time, and its List view shares that one cursor so the two views never
 * disagree about what is loaded (AGL-3327). Every filter and the search are
 * on its query, which has no count to divide into pages beside the
 * cursor, so a page number would be a number about the wrong thing. The storefront product grid is a
 * shopper's browse surface on a published site, where a pager is a different
 * design decision from a console list's.
 *
 * Listed rather than skipped: an exclusion nobody wrote down is
 * indistinguishable from one nobody noticed.
 */
const LOAD_MORE_ALLOWED = [
  'apps/console/components/media/media-library.component.tsx',
  'libs/plugins/commerce/src/lib/components/product-grid.tsx',
  // The Sites page's site CARDS (AGL-3321): a tile grid, like the media
  // library and the product grid, and kept a grid of cards rather than made a
  // table. Each "Load more" widens the served query by a page — the query
  // over the reader's site memberships, every filter and the search on it —
  // so what grows is always a page of the answer, never a loaded window.
  'apps/console/app/(app)/[orgSlug]/hosts/page.tsx',
  // The domain search's results (AGL-3962), drawn by the site's Get a domain
  // card and the workspace's Buy a domain dialog (AGL-4040): one search
  // answers at most MAX_CANDIDATES (24) names, all fetched and priced at
  // once, and "Show N more" only reveals the rest of that answer after the
  // first six. Nothing is loaded and nothing grows past the one answer, so
  // there is no page to turn.
  'libs/plugins/domains/src/lib/components/domain-search.component.tsx',
  // The Data page's dataset rail (AGL-4047): the datasets as vertical TABS,
  // each at its own address, with the open dataset's records table (which
  // pages on the shared footer) beside them. "Show more datasets" widens the
  // rail's query by DATASET_LIST_WINDOW so a workspace with more than one
  // window of datasets can reach every tab; a pager under a tab rail would
  // hide the open dataset's own tab whenever the reader turned it.
  'libs/plugins/data/src/lib/components/host-datasets-card.component.tsx',
  // The Collection Entries element (AGL-4292): a list of cards on a PUBLISHED
  // site, like the product grid, where the site's owner picks between Load
  // more and Entries per page. It reveals entries the page already holds, so
  // nothing is fetched. The second file only names the button in its settings.
  'libs/plugins/mui/src/lib/components/collection-entries-footer.tsx',
  'libs/plugins/mui/src/lib/components/collection-entries.tsx',
]

/**
 * Surfaces that still GROW instead of paging, and what stands in the way.
 *
 * A second list rather than more entries in the one above, for the same reason
 * `OWES_A_FOOTER` is not `NOT_A_LIST`: an exemption and a debt read identically
 * in an allow-list, and the debt is the one that has to shrink. This one is
 * ratcheted below; the exemption above is not.
 *
 * They were invisible until the check learned the other spellings — see the
 * pattern, which used to demand the exact string `'Load more'`.
 */
const GROWS_INSTEAD_OF_PAGING: Array<[string, string]> = [
  [
    'apps/console/components/org-switcher-nav.component.tsx',
    'The workspace switcher: a cursor feed inside a NAV menu, where the row ' +
      'count is the accounts one person belongs to and the control is a ' +
      'dropdown rather than a list surface. The two workspace PAGES it shared ' +
      'the button with now page on the shared footer; this one keeps growing ' +
      'because a menu that reveals as you scroll is not the same act as a ' +
      'list you page — a pager inside a dropdown puts a Next button under a ' +
      'search field and makes finding a workspace take two controls.',
  ],
  [
    'apps/console/app/(app)/[orgSlug]/billing/(sections)/invoices/page.tsx',
    'Invoices, one per month forever, behind a "Load older invoices" that ' +
      'only goes one way. Billing is out of this pass’s scope, and the same ' +
      'table is already named in `OWES_A_FOOTER` for the footer it lacks.',
  ],
]

/** A literal page-size array anywhere in a footer prop. */
const LITERAL_OPTIONS = /(?:rowsPerPage|pageSize)Options=\{\[/
/**
 * A literal label in the size-menu slot, in either spelling — the JSX prop
 * (`labelRowsPerPage="…"`) and the `slotProps` object form the grid family
 * has to use (`labelRowsPerPage: '…'`).
 */
const LITERAL_LABEL = /labelRowsPerPage(?:=|:\s*)(?:["']|\{\s*['"])/

describe('the console has one table footer (AGL-2501)', () => {
  it.each(FOOTERS)('%s takes the shared options and label', (_label, path) => {
    const source = read(path)
    expect(source).toContain('TABLE_PAGE_SIZE_OPTIONS')
    expect(source).toContain('TABLE_ROWS_PER_PAGE_LABEL')
  })

  it.each(FOOTERS)('%s hardcodes neither of them', (_label, path) => {
    const source = read(path)
    expect(source).not.toMatch(LITERAL_OPTIONS)
    expect(source).not.toMatch(LITERAL_LABEL)
  })

  it('THE CONTROL: those patterns catch what they are meant to catch', () => {
    // Guard the guard. A regex that matched nothing would let every
    // assertion above pass on a file that had gone back to literals.
    expect('rowsPerPageOptions={[10, 25, 50]}').toMatch(LITERAL_OPTIONS)
    expect('pageSizeOptions={[5, 10, 15]}').toMatch(LITERAL_OPTIONS)
    expect(`labelRowsPerPage="Entries per page:"`).toMatch(LITERAL_LABEL)
    expect(`labelRowsPerPage: 'Rows per page:'`).toMatch(LITERAL_LABEL)
    expect('rowsPerPageOptions={TABLE_PAGE_SIZE_OPTIONS}').not.toMatch(
      LITERAL_OPTIONS,
    )
    expect('labelRowsPerPage={TABLE_ROWS_PER_PAGE_LABEL}').not.toMatch(
      LITERAL_LABEL,
    )
    expect('labelRowsPerPage: TABLE_ROWS_PER_PAGE_LABEL').not.toMatch(
      LITERAL_LABEL,
    )
  })

  it('every list starts on the SMALLEST page size', () => {
    // options rather than against `10`, so the rule outlives the number: a
    // default that stops being the minimum is the failure, whatever the
    // minimum becomes.
    expect(TABLE_PAGE_SIZE_DEFAULT).toBe(Math.min(...TABLE_PAGE_SIZE_OPTIONS))
    expect(TABLE_PAGE_SIZE_DEFAULT).toBe(TABLE_PAGE_SIZE_OPTIONS[0])
  })

  it('every list starts on the same page size', () => {
    // The lists that own their own page-size state, and the one that sets it
    // through `initialState`. The team list left for the shared grid
    // (AGL-3317), whose default is asserted with the grid family. A default that differs per list is the
    // most visible half of the inconsistency — it is the number on screen.
    for (const path of [
      'apps/console/components/screens-hierarchy-table.component.tsx',
      // The content entries window, which the provider above the three content
      // routes owns rather than the page that draws its footer. Asserted where
      // the state lives, for the same reason the layouts page is not named
      // here: a path that only MENTIONS the constant in prose satisfies a
      // source-text check without the rule holding anywhere.
      'apps/console/components/content/content-scope.context.tsx',
      'apps/console/components/analytics/pages-traffic-table.component.tsx',
      'libs/shared/ui/jsx/src/lib/components/list-table.component.tsx',
      // The shared window hook, which is where a server-paged list gets its
      // default now — the layouts page used to hold this state itself and no
      // longer does, so the constant has to be asserted where it moved to or
      // the rule quietly stops covering every list that adopts the hook.
      'libs/tenant/feature/instance/src/lib/hooks/use-paged-collection.ts',
    ]) {
      expect(read(path)).toContain('TABLE_PAGE_SIZE_DEFAULT')
    }
    // And the default is one the options menu can actually select — a
    // default outside the menu renders an out-of-range MUI select warning
    // and a blank size box.
    expect(TABLE_PAGE_SIZE_OPTIONS).toContain(TABLE_PAGE_SIZE_DEFAULT)
  })

  it('labels the size menu with a generic noun, on every list', () => {
    // Including the screens tree, which pages TOP-LEVEL screens: that
    // difference belongs in the COUNT, and the count says so.
    expect(TABLE_ROWS_PER_PAGE_LABEL).toBe('Rows per page:')
    expect(read(FOOTERS[1][1])).toContain('top-level')
  })
})

/**
 * No list may grow its own pager again (AGL-2501, extended).
 *
 * A constant and a component are not enough on their own: the previous round
 * of this left four grammars standing, and every one of them began as a
 * reasonable two-button Stack written next to the list it served. This walks
 * the console's component tree and fails on the SHAPE, which is the only
 * version of the guard that survives the next list.
 */
const CONSOLE_COMPONENTS = join(__dirname, '..', 'components')
/**
 * The console's PAGES, which no walk in this file used to reach.
 *
 * Every check here walked `apps/console/components` and the plugin trees and
 * stopped there — so the layouts page, the screens page and every other list
 * that lives in the route tree sat outside a guard whose name says it covers
 * the console. Three of them were still on the unordered `limit()` this file
 * exists to catch, one directory over from the assertion that would have
 * caught them.
 */
const CONSOLE_PAGES = join(__dirname, '..', 'app')

function tsxFilesUnder(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...tsxFilesUnder(path))
      continue
    }
    if (entry.name.endsWith('.tsx') && !entry.name.includes('.spec.')) {
      found.push(path)
    }
  }
  return found
}

/**
 * Every plugin's console components, not one plugin's.
 *
 * The previous version of this walk named `libs/plugins/commerce` outright,
 * so the marketplace grid, the template gallery and the datasets table — all
 * lists, all rendering their whole window at once — sat outside a guard whose
 * name says it covers plugin console cards.
 */
function pluginComponentFiles(): string[] {
  const root = join(REPO, 'libs', 'plugins')
  const found: string[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const components = join(root, entry.name, 'src', 'lib', 'components')
    try {
      found.push(...tsxFilesUnder(components))
    } catch {
      // A plugin with no components directory. Not every plugin renders.
    }
  }
  return found
}

/** A hand-rolled pager: a Previous label and a Next label in one file. */
const handRolledPager = (source: string) =>
  /\{'Previous'\}/.test(source) && /\{'Next'\}/.test(source)

describe('no list hand-rolls a pager (AGL-2501)', () => {
  it('THE CONTROL: the shape check catches what it is meant to catch', () => {
    // Guard the guard. A check that matched nothing would pass over a console
    // that had grown ten new two-button pagers.
    expect(handRolledPager(`<Button>{'Previous'}</Button><Button>{'Next'}</Button>`)).toBe(
      true,
    )
    expect(handRolledPager(`<ListPagination page={0} />`)).toBe(false)
  })

  it('no console or plugin component renders its own Previous/Next pair', () => {
    const offenders = [
      ...tsxFilesUnder(CONSOLE_COMPONENTS),
      ...tsxFilesUnder(CONSOLE_PAGES),
      ...pluginComponentFiles(),
    ]
      .filter((path) => handRolledPager(readFileSync(path, 'utf8')))
      .map((path) => path.replace(`${REPO}/`, ''))
    expect(offenders).toEqual([])
  })

  it.each(SHARED_FOOTER)('%s renders the shared footer', (_label, path) => {
    expect(read(path)).toContain('<ListPagination')
  })

  it.each(SHARED_FOOTER)('%s does not re-decide the page size', (_label, path) => {
    const source = read(path)
    expect(source).not.toMatch(LITERAL_OPTIONS)
    expect(source).not.toMatch(LITERAL_LABEL)
  })
})

describe('no list keeps a bespoke "Load more" (AGL-2501)', () => {
  const CONSOLE_ROOT = join(REPO, 'apps', 'console', 'components')
  /**
   * A button that GROWS the list, in any of the spellings this repo uses.
   *
   * `/'Load more'/` was the whole check, and three things walked past it. The
   * workspace lists say `'Load more workspaces'`, so the closing quote never
   * arrived where the pattern wanted it. The staff audit log said
   * `'Load older'`. And the site activity card said `Show ${more} more`, which
   * is how a FOURTH pagination grammar stood beside this guard for as long as
   * the guard existed — the one failure it was written to prevent.
   *
   * So the shape, not the string: a quoted or templated label that opens with
   * Load or Show and carries `more` or `older`. It stays narrow enough not to
   * fire on the counts this console writes everywhere — `+${n} more`,
   * `Confirm ${n} more` — because those do not begin with the verb.
   */
  const LOADS_MORE =
    /(['"`])(?:Load|Show)\s[^'"`]*\b(?:more|older)\b[^'"`]*\1/
  const repoRelative = (path: string) => path.replace(`${REPO}/`, '')

  it('THE CONTROL: the check catches every spelling, and no counts', () => {
    expect(LOADS_MORE.test(`<Button>{'Load more'}</Button>`)).toBe(true)
    expect(
      LOADS_MORE.test(`{loadingMore ? 'Loading…' : 'Load more'}`),
    ).toBe(true)
    // The three that escaped it, each of which was a real surface.
    expect(LOADS_MORE.test(`{'Load more workspaces'}`)).toBe(true)
    expect(LOADS_MORE.test(`{'Load older invoices'}`)).toBe(true)
    expect(LOADS_MORE.test('{`Show ${more} more`}')).toBe(true)
    // And what it must NOT claim: a count is not a pager.
    expect(LOADS_MORE.test('{`+${n} more`}')).toBe(false)
    expect(LOADS_MORE.test('{`Confirm ${n} more`}')).toBe(false)
    expect(LOADS_MORE.test(`<ListPagination page={0} />`)).toBe(false)
  })

  it('THE CONTROL: it reads code, not the prose that discusses it', () => {
    // This check used to read raw source, so a docblock explaining the rule
    // broke the rule — which is not a hypothetical: the activity card's
    // conversion is documented in the card, quoting the button it removed.
    expect(
      LOADS_MORE.test(
        withoutComments(`/* the old 'Load more' button */\nconst x = 1`),
      ),
    ).toBe(false)
  })

  it('only the documented grids and the owed list still grow', () => {
    const growing = [
      ...tsxFilesUnder(CONSOLE_ROOT),
      ...tsxFilesUnder(join(REPO, 'apps', 'console', 'app')),
      ...pluginComponentFiles(),
    ]
      .filter((path) => LOADS_MORE.test(withoutComments(readFileSync(path, 'utf8'))))
      .map(repoRelative)
    const owed = GROWS_INSTEAD_OF_PAGING.map(([path]) => path)
    expect(
      growing.filter(
        (path) => !LOAD_MORE_ALLOWED.includes(path) && !owed.includes(path),
      ),
    ).toEqual([])
    // The debt only ever shrinks, and every entry still describes a surface
    // that really does grow — a stale line here widens the exemption silently.
    expect(GROWS_INSTEAD_OF_PAGING).toHaveLength(2)
    for (const path of owed) expect(growing).toContain(path)
  })

  it('THE CONTROL: the plugin walk reaches more than one plugin', () => {
    // The walk named `commerce` and only commerce, so every list the
    // marketplace and data plugins rendered was outside the guard that was
    // supposed to cover plugin console cards — which is how three of them
    // stayed unconverted while this file read as complete. A walk that has
    // narrowed back to one plugin would pass every assertion above by
    // finding nothing.
    const reached = new Set(
      pluginComponentFiles().map(
        (path) => repoRelative(path).split('/')[2],
      ),
    )
    expect(reached.size).toBeGreaterThan(1)
    for (const plugin of ['commerce', 'marketplace', 'data']) {
      expect(reached.has(plugin)).toBe(true)
    }
  })

  it('the allowlist names files that EXIST and still load more', () => {
    // An allowlist entry that has gone stale silently widens the exemption.
    for (const path of LOAD_MORE_ALLOWED) {
      expect(read(path)).toMatch(LOADS_MORE)
    }
  })
})

/**
 * A paged list names its ORDER (AGL-2501, and the six times before it).
 *
 * `limit()` with no `orderBy` is not "the first N". Firestore answers it in
 * document-id order, and every collection here is keyed by a generated id — so
 * the window is a pseudo-random sample of the collection. It then gets sorted
 * in the browser, which is what makes the bug invisible: the rows on screen
 * are in a believable order, they are simply the wrong rows, and the ones
 * missing leave no gap to notice.
 *
 * This has now been the same bug seven times in this repo. A guard that names
 * the SHAPE is the only version that survives the eighth: any file with a
 * footer under it, that builds a capped Firestore query, has to say what the
 * cap is a cap ON.
 *
 * It is a coarse check — one `orderBy` anywhere in a file with several queries
 * satisfies it — and coarse is what catches the failure that actually happens,
 * which is a paged list with no ordering anywhere in sight.
 */
const UNORDERED_BY_DESIGN = [
  /*
   * A coupon's document ID *is* its code. Document-id order is therefore
   * already the alphabetical order the list wants, so the default is not a
   * fallback here — it is the intended ordering, named in the file.
   *
   * Listed rather than skipped: an exemption nobody wrote down is
   * indistinguishable from one nobody noticed.
   */
  'libs/plugins/commerce/src/lib/components/console/host-coupons-card.component.tsx',
]

/**
 * Source with comments removed.
 *
 * Every file in this list DISCUSSES `limit()` and `orderBy()` — several of
 * them at length, because that is where the reasoning for the current query
 * lives. Reading the prose would make the check pass on a file whose
 * explanation survived and whose query did not.
 */
const withoutComments = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, (_match, before) => before)

/**
 * A list is a file that DRAWS one, not a file somebody remembered to list.
 *
 * The check above walked two hand-written arrays, so it could only ever ask
 * the question of surfaces already converted — which is how four console
 * lists (the layouts page, the components card, the templates library and the
 * screens tree's read) stayed on an unordered `limit()` while this file read
 * as complete. The walk asks every file that renders a footer.
 *
 * A file that caps a query and draws NO footer is out of scope here on
 * purpose: it is a lookup — a picker's option list, a provider's cache, an
 * editor's working set — and those are a different question from a list, with
 * a different answer. This guard is about the surfaces a reader pages
 * through.
 */
/**
 * A file NAMES its order when it writes an `orderBy` — or when it asks
 * through the shared builder that carries one.
 *
 * The plugin cards moved their ordering into `collectionPage` /
 * `collectionCeiling` for the same reason the console's four artifact lists
 * moved theirs into `hostArtifactQuery`: the decision is subtle, identical
 * everywhere, and wrong in a way nobody sees. A guard that only knew the word
 * would have reported every one of those conversions as unordered.
 *
 * `useListQuery` and `listQueryConstraints` are the same case for a list
 * whose query is planned (AGL-3321): the plan always carries one order, and
 * the query ends in it.
 */
const NAMES_ITS_ORDER =
  /\borderBy\(|\bcollectionPage\(|\bcollectionCeiling\(|\blistQueryConstraints\(|\buseListQuery(<[^>]*>)?\(/

const DRAWS_A_FOOTER =
  /<ListPagination|<ListTable|<DataTableComponent|<TablePagination|<DataGrid|<ScreensHierarchyTable/

/** Every file in the console and the plugins that renders a paginated list. */
function footerFiles(): string[] {
  return [
    ...tsxFilesUnder(CONSOLE_COMPONENTS),
    ...tsxFilesUnder(CONSOLE_PAGES),
    ...pluginComponentFiles(),
  ].filter((path) => DRAWS_A_FOOTER.test(withoutComments(readFileSync(path, 'utf8'))))
}

describe('every list that DRAWS a footer names its order (AGL-2501)', () => {
  const repoRelative = (path: string) => path.replace(`${REPO}/`, '')

  it('THE CONTROL: the footer check catches what it is meant to catch', () => {
    // Guard the guard. A pattern that matched nothing would leave the walk
    // below with an empty set and every assertion vacuously true.
    expect(DRAWS_A_FOOTER.test(`<ListPagination page={0} />`)).toBe(true)
    expect(DRAWS_A_FOOTER.test(`<ListTable rows={rows} />`)).toBe(true)
    expect(DRAWS_A_FOOTER.test(`<Stack><Button>More</Button></Stack>`)).toBe(false)
  })

  it('THE CONTROL: the walk reaches the console PAGES, not only components', () => {
    // The narrowing this widening exists to prevent. A walk that lost the
    // route tree would pass every assertion below by never looking at the
    // three lists that were broken.
    const reached = footerFiles().map(repoRelative)
    expect(
      reached.some((path) => path.startsWith('apps/console/app/')),
    ).toBe(true)
    expect(
      reached.some((path) => path.startsWith('apps/console/components/')),
    ).toBe(true)
    expect(
      reached.some((path) => path.startsWith('libs/plugins/')),
    ).toBe(true)
  })

  it('THE CONTROL: some of those lists really do cap a query', () => {
    // Otherwise the filter below is satisfied by a set of files that never
    // touch Firestore, and the guard passes by never testing anything.
    const capped = footerFiles().filter((path) =>
      /\blimit\(/.test(withoutComments(readFileSync(path, 'utf8'))),
    )
    expect(capped.length).toBeGreaterThan(5)
  })

  it('no list caps a query it has not ordered', () => {
    const unordered = footerFiles()
      .map(repoRelative)
      .filter((path) => !UNORDERED_BY_DESIGN.includes(path))
      .filter((path) => {
        const code = withoutComments(read(path))
        return /\blimit\(/.test(code) && !NAMES_ITS_ORDER.test(code)
      })
    expect(unordered).toEqual([])
  })

  it('THE CONTROL: asking through the builder counts, a bare cap does not', () => {
    // Guard the widened guard. `collectionPage`/`collectionCeiling` carry the
    // `orderBy` for their callers, so a file that asks through one has named
    // its order without writing the word — and a pattern that did not know
    // that would report every converted card as unordered. A pattern that
    // accepted anything would report none.
    expect(NAMES_ITS_ORDER.test("orderBy('createdAt', 'desc')")).toBe(true)
    expect(NAMES_ITS_ORDER.test('collectionPage(ref, pageLimit)')).toBe(true)
    expect(NAMES_ITS_ORDER.test('collectionCeiling(ref, CEILING)')).toBe(true)
    expect(NAMES_ITS_ORDER.test('useListQuery<Row>({ collection, declaration })')).toBe(true)
    // A list query plan's constraints end in the plan's one order (AGL-3321).
    expect(NAMES_ITS_ORDER.test('listQueryConstraints(plan)')).toBe(true)
    expect(NAMES_ITS_ORDER.test('query(ref, ...listQueryConstraints(plan), limit(11))')).toBe(true)
    expect(NAMES_ITS_ORDER.test('query(ref, limit(200))')).toBe(false)
  })
})

/**
 * The plugin console lists share ONE ordering decision (AGL-2501).
 *
 * `hostArtifactQuery` answered this for the console's four site-artifact
 * lists and could not share the answer: an app cannot be imported from a
 * library, so every plugin card faced the same question alone and eleven of
 * them answered it by not ordering at all. `collectionPage` and
 * `collectionCeiling` are that decision where a plugin can ask for it, and
 * this asserts the decision itself rather than that a file contains a word.
 */
describe('the shared plugin query builder orders on the document NAME', () => {
  const BUILDER =
    'libs/tenant/feature/instance/src/lib/hooks/host-collection-queries.ts'

  it('orders on the document id, and on no FIELD', () => {
    const builder = withoutComments(read(BUILDER))
    expect(builder).toContain('orderBy(documentId())')
    // The three that look safe and are not: `/api/hosts/resources` validates
    // no field for presence, and `IMPORTABLE_FIELDS` copies a name only if
    // the exported document carried one — so ordering on any of these hides
    // rows rather than mis-sorting them.
    for (const field of ['name', 'displayName', 'createdAt', 'updatedAt']) {
      expect(builder).not.toContain(`orderBy('${field}'`)
    }
  })

  it('the CEILING probes one document past itself', () => {
    // `length >= ceiling` is wrong at exactly the count that equals the
    // ceiling, which is the one collection size where a reader is told rows
    // are missing and none are.
    const builder = withoutComments(read(BUILDER))
    expect(builder).toMatch(/limit\(ceiling \+ 1\)/)
    expect(builder).toMatch(/rows\.length > ceiling/)
  })

  it('the console re-exports the probe rather than keeping a copy', () => {
    // Two implementations of "can this bounded list admit it is bounded" is
    // how the two halves of the console come to disagree about it.
    const consoleUtil = read('apps/console/utils/host-artifact-queries.ts')
    expect(consoleUtil).toContain('host-collection-queries')
    expect(withoutComments(consoleUtil)).not.toContain(
      'export function ceilingedWindow',
    )
  })
})

/**
 * The four site artifact lists share ONE ordering decision (AGL-2501).
 *
 * They read four different collections under `hosts/{id}` and every one of
 * them faces the same question: `orderBy` matches only documents that HAVE
 * the field, so ordering on `displayName` — the field all four are sorted by
 * on screen — hides every artifact a writer created without one. Four call
 * sites answering that separately is how three of them answered it by not
 * ordering at all.
 *
 * The screens tree asks `hostArtifactQuery`, where the answer lives. The
 * layouts, components and templates lists page their LIST QUERY (AGL-3321),
 * whose declarations in `artifact-list-queries.ts` all walk
 * `ARTIFACT_LIST_ORDER` — the document name — so this asserts both halves:
 * that each surface asks through its own route, and that the route orders on
 * the name.
 */
const ARTIFACT_LISTS: Array<[string, string]> = [
  ['layouts', 'apps/console/app/(app)/[orgSlug]/hosts/[host]/layouts/page.tsx'],
  ['components', 'apps/console/components/host-components-card.component.tsx'],
  [
    'templates',
    'apps/console/components/templates/host-templates-card.component.tsx',
  ],
]

describe('the site artifact lists share one ordering decision (AGL-2501)', () => {
  it('the screens tree asks through the shared builder', () => {
    const code = withoutComments(
      read('apps/console/app/(app)/[orgSlug]/hosts/[host]/screens/page.tsx'),
    )
    expect(code).toContain('hostArtifactQuery(')
  })

  it.each(ARTIFACT_LISTS)('the %s list pages its list query', (_label, path) => {
    const code = withoutComments(read(path))
    expect(code).toContain('useListQuery<')
    expect(code).toMatch(/_LIST_QUERY\b/)
    // And does not go around it. A second capped query written beside the
    // list's own is how a list ends up with two orderings, only one of which
    // anybody reviews — so these files build no `limit()` of their own at
    // all. (Uncapped reads are untouched: the templates card counts its
    // library with a server aggregate, which is a different question.)
    expect(code).not.toMatch(/\blimit\(/)
  })

  it('every list query walks the document NAME, which cannot be absent', () => {
    // The decision itself, asserted where it lives. `orderBy('displayName')`
    // would not mis-sort these lists, it would silently drop every artifact
    // created without a name — a worse failure, and an invisible one.
    const builder = withoutComments(
      read('apps/console/utils/host-artifact-queries.ts'),
    )
    expect(builder).toContain('orderBy(documentId())')
    expect(builder).not.toMatch(/orderBy\('displayName'/)
    for (const declaration of [LAYOUT_LIST_QUERY, COMPONENT_LIST_QUERY, TEMPLATE_LIST_QUERY]) {
      // The walk is the DEFAULT. Every other order is a header the reader
      // picked (AGL-3680), on a field every writer stamps and a backfill
      // filled in — `artifact-list-indexes.spec.ts` holds those.
      expect(declaration.sorts[0]).toEqual(ARTIFACT_LIST_ORDER)
      for (const sort of declaration.sorts.slice(1)) expect(sort.column).toBeTruthy()
    }
    expect(ARTIFACT_LIST_ORDER).toEqual({ path: LIST_QUERY_ID_PATH, direction: 'asc' })
  })

  it('none of them re-sorts the page it was handed', () => {
    // Sorting a server-ordered page in the browser is what made the original
    // bug invisible: the rows run in a believable order and are the wrong
    // rows.
    for (const [, path] of ARTIFACT_LISTS) {
      expect(withoutComments(read(path))).not.toMatch(/\.sort\(\s*\(/)
    }
  })

  it('the screens tree probes for what its ceiling could not read', () => {
    // A tree cannot be sliced by document, so it reads a ceiling. A ceiling
    // with no probe is a partial site rendered as a whole one, which is the
    // failure the pager solves for every other list.
    const code = withoutComments(
      read('apps/console/app/(app)/[orgSlug]/hosts/[host]/screens/page.tsx'),
    )
    expect(code).toContain('ceilingedWindow')
    expect(code).toMatch(/WINDOW \+ 1/)
  })
})

describe('a paged list names its order (AGL-2501)', () => {
  it('THE CONTROL: the comment stripper reads code, not prose', () => {
    // Both halves matter. A stripper that removed nothing would let a file
    // pass on its own docblock; one that removed everything would make every
    // assertion below vacuous.
    expect(withoutComments(`// query(x, limit(200))\nquery(y, orderBy('a'))`))
      .not.toContain('limit(')
    expect(withoutComments(`/* limit(200) */\nquery(y, limit(10))`)).toContain(
      'limit(',
    )
    // A `//` inside a URL is not a comment, and several of these files carry
    // license headers full of them.
    expect(withoutComments(`const u = 'https://example.test/x'`)).toContain(
      'https://example.test',
    )
  })

  it('every paged list that caps a query also orders it', () => {
    const unordered = [...FOOTERS, ...SHARED_FOOTER]
      .map(([, path]) => path)
      .filter((path) => !UNORDERED_BY_DESIGN.includes(path))
      .filter((path) => {
        const code = withoutComments(read(path))
        return /\blimit\(/.test(code) && !NAMES_ITS_ORDER.test(code)
      })
    expect(unordered).toEqual([])
  })

  it('THE CONTROL: some of those files do cap a query', () => {
    // Otherwise the filter above is satisfied by a list of files that never
    // touch Firestore, and the test passes by never testing anything.
    const capped = [...FOOTERS, ...SHARED_FOOTER]
      .map(([, path]) => path)
      .filter((path) => /\blimit\(/.test(withoutComments(read(path))))
    expect(capped.length).toBeGreaterThan(5)
  })

  it('the exemption still EXISTS and still explains itself', () => {
    // An allow-list entry that has gone stale silently widens the exemption —
    // and this one is only safe while the reason in the file is still true.
    for (const path of UNORDERED_BY_DESIGN) {
      const source = read(path)
      expect(withoutComments(source)).toMatch(/\blimit\(/)
      expect(source).toContain('document ID is its CODE')
    }
  })
})


/**
 * A TABLE with no footer under it (AGL-2501, and the reason this kept being
 * found one at a time).
 *
 * Every check above this point looks for a PAGER — a hand-rolled Previous/Next
 * pair, a "Load more", a `limit()` that forgot its `orderBy`. A card that
 * renders a `<Table>` over an array it already holds matches none of them: it
 * has no pager to be inconsistent, no cap to be unordered, and no footer at
 * all. So three consecutive sweeps each scoped to a directory found these one
 * at a time, and the guard was silent between them because it was looking for
 * the wrong shape.
 *
 * This looks for the shape that actually matters: rows mapped into a `<Table>`
 * (or a grid with its own footer switched off) and nothing under them. Every
 * such file must be classified — converted, or named here with the reason it
 * is not a list. A file in neither list fails, which is what stops the next
 * one arriving unnoticed.
 *
 * `ScrollTable` counts as a table, because it is one: it is MUI's `Table` in a
 * box that scrolls sideways (AGL-3045), the only way a table outside the
 * shared grid may be drawn at all. A detector that knew only `<Table` would go
 * blind to every table the moment it gained its scroll box, and each
 * classification below would read as stale while its table stood unchanged.
 */
const RENDERS_A_TABLE = /<(?:Scroll)?Table\b/
const MAPS_ROWS_INTO_IT = /\.map\([\s\S]{0,400}?<TableRow/
/** A grid renders its own footer unless the caller turns it off. */
const GRID_FOOTER_SWITCHED_OFF = /hideFooter/
/**
 * A capped Firestore read — which is what makes a repeated element a LIST.
 *
 * The `<Table>` shape above found ten plugin surfaces and the owner went on
 * finding more, because a table is not how most of this console draws a list:
 * a row here is a `<Stack direction="row">` in a `CardDisplay`, and the
 * redirects, variables, functions, workflows, events and campaign lists were
 * every one of them that shape. A check that only knew about `<TableRow>` was
 * asking the wrong question for the third time.
 *
 * `limit(` is the half that keeps this from firing on everything. A row built
 * from a constant — a menu of statuses, a set of tabs, a form's fields — is a
 * fixed vocabulary and always was; a row built from a CAPPED COLLECTION READ
 * is a window over something that grows, which is the entire subject of this
 * file.
 *
 * `collectionPage` and `collectionCeiling` count as the same thing, because
 * they ARE it: the cap moved inside the shared query builders and the word
 * `limit` moved with it, so a card converted to them left this detector's
 * sight whether or not it grew a footer. That is the shape of a guard that
 * retires itself — the more of this list is fixed the right way, the less of
 * the console the check can still see.
 *
 * `pluginRecordListQuery` counts for the same reason (AGL-3080): a plugin
 * reading ANOTHER plugin's records asks the owner's list source for a window
 * of `limit` documents, and the `limit(` is in the owner's module, not here.
 */
const READS_A_CAPPED_COLLECTION =
  /\blimit\(|\bcollection(?:Page|Ceiling)\(|\bpluginRecordListQuery\(/
/**
 * The repeated ROW elements, as this codebase actually writes them.
 *
 * Derived from the surfaces rather than guessed: every unpaginated plugin list
 * mapped into one of these. `MenuItem` is deliberately absent — a picker's
 * options are a lookup and not a list a reader pages through, which is the
 * same line the ordering guard above draws. `Box` is absent for the opposite
 * reason: it is the wrapper every non-list also uses, so including it bought
 * two more files and no more lists.
 *
 * `OpenableListRow` is the shared row a hand-drawn list's `Stack` became
 * when its inline buttons moved into a ⋮ menu (2026-12-01).
 */
const MAPS_INTO_ROWS =
  /\.map\([\s\S]{0,400}?<(TableRow|ListItem|ListItemButton|Card|Paper|Accordion|Stack|Grid|OpenableListRow)\b/
/**
 * `StaffListPagination` counts: it is `ListPagination` with the page size
 * fixed by the route behind it, and a check that missed it would report three
 * already-paged staff lists as unpaginated.
 */
const RENDERS_A_FOOTER = /<ListPagination|<TablePagination|<StaffListPagination/

const unpaginatedTable = (source: string) => {
  const code = withoutComments(source)
  if (RENDERS_A_FOOTER.test(code)) return false
  return (
    (RENDERS_A_TABLE.test(code) && MAPS_ROWS_INTO_IT.test(code)) ||
    (READS_A_CAPPED_COLLECTION.test(code) && MAPS_INTO_ROWS.test(code)) ||
    GRID_FOOTER_SWITCHED_OFF.test(code)
  )
}

/**
 * Every table in the console AND in the plugins.
 *
 * The walk stopped at `apps/console`, which is how a sweep that found twelve
 * of these could report itself complete with twenty-five more standing one
 * directory over. A plugin console card is the same surface as a console one —
 * it renders into the same shell, under the same header, for the same reader —
 * and the collections behind the plugin cards are the ones that grow FASTEST:
 * a site's form submissions, its leads, its stock ledger, its suppression list.
 */
function tablesWithoutFooters(): string[] {
  return [
    ...tsxFilesUnder(CONSOLE_PAGES),
    ...tsxFilesUnder(CONSOLE_COMPONENTS),
    ...pluginComponentFiles(),
  ]
    .filter((path) => unpaginatedTable(readFileSync(path, 'utf8')))
    .map((path) => path.replace(`${REPO}/`, ''))
    .sort()
}

/**
 * NOT a list: a fixed or bounded set, where a pager would be a control about
 * nothing and the second page would always be empty.
 *
 * The distinction is what the row COUNT is a function of. A row per US state,
 * per configuration knob, per month in a fixed window or per line of a
 * statutory form is bounded by the taxonomy; a row per invoice, per version or
 * per audited action is bounded by how long the account has existed.
 */
const NOT_A_LIST: Array<[string, string]> = [
  [
    'libs/plugins/events-calendar/src/lib/components/event-v2-fields.tsx',
    'A site’s event categories (AGL-4252): read whole, at most ' +
      'EVENT_CATEGORY_MAX (30) per site, ordered by the merchant. A short, ' +
      'bounded list a person keeps, not a feed.',
  ],
  [
    'libs/plugins/domains/src/lib/components/domains-page.component.tsx',
    'The workspace’s Domains page (AGL-4040): every name the workspace holds, ' +
      'read whole from the registrations route, which answers at most 50 and a ' +
      'workspace may hold at most 25 (MAX_HELD_PER_WORKSPACE). A complete, ' +
      'bounded list, sorted by every column on the client.',
  ],
  [
    'libs/plugins/domains/src/lib/components/dns-records-section.component.tsx',
    'One domain’s DNS records (AGL-4040): the zone as the registrar lists it, ' +
      'read whole (the driver walks at most five pages of 100), one row per ' +
      'record a person added. A zone, not a feed: it does not grow with time.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/pos-devices-card.component.tsx',
    'The hardware at the tills (AGL-3607, AGL-3608): the Stripe Terminal ' +
      'card readers the site registered — the readers route reads at most 50 ' +
      '— and the customer displays paired to each register, at most 10 per ' +
      'register over the `limit(25)` registers. A row per physical device, ' +
      'bounded by what fits on a counter rather than by how long the store ' +
      'has traded.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/register-hardware-card.component.tsx',
    'One register’s devices (AGL-3619): at most 4 paired printers, 10 card ' +
      'readers and 10 displays, plus the 6 most recent print jobs as a ' +
      'health readout — whether the printer is collecting its queue — not ' +
      'a view of the print log. Every bound is a `limit()` on the query, set ' +
      'by what one till carries.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/pos-hardware-card.component.tsx',
    'One workspace’s card reader purchases (AGL-4038): the shop route reads ' +
      'the newest 50 `hardwareOrders` with `limit(50)`, and a row is one ' +
      'order of physical readers and docks, bounded by how many devices a ' +
      'store buys rather than by how long it has traded.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/pos-ops/pos-day-totals-card.component.tsx',
    'One report, not a list (AGL-4037): the day totals route answers a ' +
      'whole, bounded summary. Its footerless tables are a row per tender ' +
      '(seven at most), per register (the tills a plan allows) and per ' +
      'cashier (the staff who rang that day). The shifts table, the one that ' +
      'grows with the range, keeps the grid’s own pager. The `limit(1)` read ' +
      'only asks whether the site has a register at all.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/pos-ops/pos-staff-pins-card.component.tsx',
    'The staff with a register PIN (AGL-3609): the roster the staff-PIN ' +
      'route answers, limited to the site’s admins and editors — a row per ' +
      'seat on the site, not per anything that accrues. Its `limit(1)` read ' +
      'only asks whether the site has a register at all.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/return-detail-dialog.component.tsx',
    'ONE return (AGL-3611): a row per line coming back, bounded by the ' +
      'lines of the order it returns, and the restock panel’s location ' +
      'picker over the locations card’s own `limit(25)` window. A detail ' +
      'view of one record, where every line is part of the decision on ' +
      'screen.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/shipstation-card.component.tsx',
    'Connection details, not a list (AGL-3613): the fixed rows of the ' +
      'Custom Store form — URL, username, password — and the constant ' +
      '`SHIPSTATION_STATUS_ROWS` a merchant types into ShipStation. Nothing ' +
      'behind it grows.',
  ],
  [
    'libs/plugins/shipping/src/lib/components/label-spend-card.component.tsx',
    'Label spend by month on Billing → Usage (AGL-3612): exactly the six ' +
      'calendar months the spend route totals, a fixed window like the ' +
      'other usage summaries on that page. A row per month in a fixed ' +
      'window, never per label.',
  ],
  [
    'libs/plugins/shipping/src/lib/components/orders-batch-widget.component.tsx',
    'The rates for the orders ticked in the list (AGL-3612): a row per ' +
      'selected order, refused past `MAX_BATCH` (50) by the batch route, ' +
      'reviewed together before one purchase buys them all. A pager would ' +
      'hide part of what the Buy button is about to charge for.',
  ],
  [
    'libs/plugins/print-on-demand/src/lib/components/product-pod-source.component.tsx',
    'ONE imported product in the product editor (AGL-3641): a row per ' +
      'variant the product has, which the store caps at ' +
      '`COMMERCE_MAX_VARIANTS` (100), each beside the price set above it. ' +
      'A detail view of one record, read against the editor it sits in.',
  ],
  [
    'libs/plugins/funnels/src/lib/components/funnel-results.component.tsx',
    "One funnel's results by source (AGL-3605): at most `FUNNEL_SOURCE_ROWS` sources and " +
      'an Other row, ranked by the compute, beside the step figures they ' +
      'break down. A summary of one result, not a list to page through.',
  ],
  [
    'apps/console/components/transfer-hub/org-package-import.component.tsx',
    'The dry run of ONE package file (AGL-3535): a row per item the file ' +
      'carries, each with the choice it needs, beside the references and ' +
      'warnings that have to be answered before Import. Bounded by the file ' +
      '(`TRANSFER_PACKAGE_MAX_ITEMS`), and a reader must see every item they ' +
      'are deciding before they acknowledge the whole — a pager would hide ' +
      'the choices Import waits on.',
  ],
  [
    'apps/console/components/transfer-hub/org-package-undo.component.tsx',
    'The items ONE package import wrote that were edited since (AGL-3535), ' +
      'each with a keep-or-undo choice. Bounded by what that import wrote, ' +
      'and every row is a decision Undo carries out together; a pager would ' +
      'put some of them out of sight of the button.',
  ],
  [
    'apps/console/components/settings/org-data-transfer-card.component.tsx',
    'Launch points, not a list (AGL-3535): the resources the workspace’s ' +
      'plugins declare — a closed set from `plugins.config.json` — and, for a ' +
      'resource moved one instance at a time, the instances to open the ' +
      'wizard on, read through the owner’s record list at a fixed window. ' +
      'Like a picker’s options, a person opening one knows which they want.',
  ],
  [
    'apps/console/components/notification-scope-table.component.tsx',
    'The per-WORKSPACE and per-SITE notification settings (AGL-3267) — a row ' +
      'per `NotificationCategory` for the scope on screen, each opening onto ' +
      'a row per type inside it, tri-state because a scope INHERITS. Both ' +
      'are closed unions, neither is a window over anything that grows, and ' +
      'a footer would hide half of a person’s own answers from the other ' +
      'half. It left ' +
      '`manage/notifications/(sections)/settings/page.tsx`, whose row this ' +
      'replaces: that page now draws no table of its own.',
  ],
  [
    'apps/console/components/notification-category-table.component.tsx',
    'The ACCOUNT-scope notification settings (AGL-3251) — a row per ' +
      '`NotificationCategory`, each opening onto a row per type inside it, ' +
      'with a channel per column. Both are closed unions: a category is a ' +
      'compile error in three places until somebody says what it does, and ' +
      'the type rows are derived from `NOTIFICATION_TYPE_LABELS` rather ' +
      'than read from anywhere. Nothing here is a window over something ' +
      'that grows, so there is no page to turn — and a footer would be ' +
      'actively wrong: the expander already hides the type rows until they ' +
      'are asked for, and hiding the CATEGORIES behind a pager would put ' +
      'half of a person’s own answers out of sight of the other half.',
  ],
  [
    'libs/plugins/ai/src/lib/components/ai-experiment-cards.component.tsx',
    'The arms of ONE A/B test, in the card that explains its result (AGL-2914) — ' +
      'the figures the explanation was written from, shown so a reader can check ' +
      'the words against them. It is bounded by the experiment itself: an arm per ' +
      'variant, and `AI_EXPERIMENT_MAX_VARIANTS` is 4. The rows are not a ' +
      'collection anybody adds to; they are the test, and a reader compares them ' +
      'against each other at a glance, which is the one thing a footer would take ' +
      'away. Nothing here pages, filters or sorts, and the table cannot outgrow ' +
      'the test it belongs to.',
  ],
  [
    'libs/plugins/crm/src/lib/components/email-templates-card.tsx',
    'The workspace’s email TEMPLATES (AGL-2658) — a settings table, one row ' +
      'per letter somebody saved, read whole under `CRM_EMAIL_TEMPLATES_LIMIT` ' +
      '(200) and ordered by name at the query. A template is written by hand ' +
      'and picked by name in the send dialog, so the collection is bounded by ' +
      'what a team will keep rather than by what customers generate: a footer ' +
      'would page a list whose whole point is to be scanned at once. The cap ' +
      'is the read, not the page — past 200 the card would need a footer.',
  ],
  [
    'libs/plugins/bookings/src/lib/components/book-meeting-action.tsx',
    'The sending site’s bookable SERVICES (AGL-2660), inside the dialog that ' +
      'drops a booking link — a chooser, not a view of the collection. It is ' +
      'read under `limit(100)`, filtered for deleted rows and sorted by name ' +
      'in the component, and it is dismissed the moment a service is picked. ' +
      'A site with more than 100 services would show an arbitrary hundred; ' +
      'that is the cap to raise, not a footer to add, since paging a picker ' +
      'inside a dialog buries the thing being picked.',
  ],
  [
    'libs/plugins/mui/src/lib/components/data-table.tsx',
    'The Table ELEMENT (AGL-2543), not a view of a collection. Its rows are ' +
      'typed into the attributes panel by the author — a feature matrix or a ' +
      'spec sheet — so there is no query behind it, nothing that grows while ' +
      'the page is open, and no cursor a footer could advance. A pager here ' +
      'would offer to page a constant the author can see in full while they ' +
      'edit it. It maps rows into itself, which is why the detector sees it: ' +
      'the map is over a parsed prop, not over documents.',
  ],
  [
    'libs/plugins/crm/src/lib/components/picklist-values-card.tsx',
    'The organization’s values for one standard CRM picklist (AGL-3298, ' +
      'AGL-3510) — a settings table, one row per value, standard or the ' +
      'merchant’s own, bounded by `CRM_PICKLIST_VALUES_MAX` (200) where the ' +
      'picklist is read and written: the values live in one ' +
      '`crmPicklists/{picklistId}` document, ' +
      'in the order the arrows on each row move. The bound is what a ' +
      'dropdown can carry, not how long the account has existed, so there ' +
      'is no second page for a footer to turn to.',
  ],
  [
    'libs/plugins/crm/src/lib/components/sharing-rules-card.tsx',
    'The organization’s record SHARING RULES (AGL-3336) — a settings table, ' +
      'one row per rule the merchant declared, bounded by ' +
      '`CRM_SHARING_RULES_MAX` (20): the card refuses a twenty-first. The ' +
      'bound is what a sharing policy anybody can reason about carries, not ' +
      'how long the account has existed, so there is no second page for a ' +
      'footer to turn to.',
  ],
  [
    'libs/plugins/crm/src/lib/components/settings-section.tsx',
    'The organization’s owner ASSIGNMENT RULES (AGL-2618) — a settings ' +
      'table, one row per rule the merchant declared, bounded by ' +
      '`CRM_ASSIGNMENT_RULES_MAX` (50) at the read itself: the rules live ' +
      'on the org document, `readCrmAssignmentSettings` slices to the cap, ' +
      'and the section refuses the fifty-first. First-match order is the ' +
      'merchant’s, moved by the arrows on each row. The bound is what a ' +
      'routing policy anybody can reason about carries, not how long the ' +
      'account has existed, so there is no second page for a footer to ' +
      'turn to.',
  ],
  [
    'apps/console/app/(app)/admin/margin-utilization/page.tsx',
    'Two tables, and neither wants a footer. The first is one row per BAND — ' +
      'a fixed vocabulary, the same rows on every load, so a pager would ' +
      'offer to page a constant. The second IS a window over a growing ' +
      'collection, and its pager is the SCAN: the route pages an id-ordered ' +
      'walk with a truncation probe and the page reports the cursor as a ' +
      'banner plus a "scan the next page" control, because four Firestore ' +
      'reads per organization is a cost that must be asked for rather than ' +
      'spent by a footer click. A second pager over rows already in memory ' +
      'would page a slice while the collection continued past it — the exact ' +
      'shape this file exists to stop — and the rendered window is bounded ' +
      'by `ceilingedWindow`, which discloses when it bit.',
  ],
  [
    'libs/plugins/email/src/lib/components/sending-sender-drawer.tsx',
    'A PICKER’s option list, which this file’s own prose puts out of scope: ' +
      'the roster read fills a select of teammates to fill a sender’s three ' +
      'fields from, and a person choosing one knows who they are looking ' +
      'for. `MenuItem` is deliberately absent from the row shapes above for ' +
      'exactly this reason; what trips the check is the `Stack` INSIDE the ' +
      'menu item that puts a name over an address. Paging it would page a ' +
      'lookup — and the read is already ceilinged at the largest per-site ' +
      'collaborator allowance any finite plan grants, so on every plan below ' +
      'Enterprise the whole entitled set fits and nothing is cut.',
  ],
  [
    'libs/plugins/email/src/lib/components/sending-domains-card.tsx',
    'The org’s proved sending identities. Not a growing collection: a domain ' +
      'is here because somebody published DNS records for it and waited for ' +
      'them to verify, so its cardinality is how many domains the business ' +
      'owns — a handful, and bounded by an act outside this product rather ' +
      'than by a read. The set arrives whole from the sending-identity ' +
      'route, so there is no client window to truncate and nothing a footer ' +
      'could page through.',
  ],
  [
    'libs/plugins/marketing/src/lib/components/email-detail.tsx',
    'One message’s report. Its tables are the message’s own facts — state, ' +
      'send time, campaign, list, template — the fixed population taxonomy, ' +
      'and the link rollup, which is bounded at WRITE time by ' +
      '`CAMPAIGN_LINK_ROLLUP_MAX` with anything past the cap counted and ' +
      'reported instead of dropped. A 50,000-recipient send draws the same ' +
      'number of rows as a fifty-recipient one.',
  ],
  [
    'libs/plugins/marketing/src/lib/components/email-template-report-card.tsx',
    'What one template’s emails did, drawn on the Email plugin’s template page. The audiences table is one row per named ' +
      'audience the template has been sent to and the caveats are a fixed ' +
      'set; the messages table is the ceilinged window the card already ' +
      'holds, and it owns up to the ceiling rather than paging a window that ' +
      'cannot be ordered on a date every writer stamps.',
  ],
  [
    'libs/plugins/email/src/lib/components/email-topics-card.tsx',
    'The org’s topic CATALOG — one row per stream a recipient can leave. Its ' +
      'cardinality is a merchant’s own vocabulary, read ordered and ceilinged ' +
      'at 200, and a preference page stops being a preference page well ' +
      'before that many checkboxes: an org that reaches the ceiling has a ' +
      'different problem than a truncated table.',
  ],
  [
    'libs/plugins/email/src/lib/components/consent-groups-card.tsx',
    'The org’s consent GROUPS (AGL-3320) — a declaration read off the org ' +
      'document, not a collection anything writes into. A site is in at most ' +
      'one group and a group names at least two, so an org has at most half ' +
      'as many groups as it has sites, each one made by hand. The table is the ' +
      'whole declaration on purpose: every change is made against all of it, ' +
      'and a pager would hide part of what the next change rewrites.',
  ],
  [
    'libs/plugins/marketing/src/lib/components/campaign-composer.tsx',
    'A FORM, not a list. Everything it maps over is a picker’s options — the ' +
      'org’s segments and lists at `limit(50)`, the site’s email designs at ' +
      '`limit(200)`, its running experiments at `limit(50)` — plus the three ' +
      'merge tags, which are a fixed set the send path resolves. A page ' +
      'control belongs under rows a reader is working through, not under the ' +
      'options of a select. The campaign’s own emails ARE a list, and they ' +
      'are in `campaign-detail-card.tsx`, where they page on the shared ' +
      'footer.',
  ],
  [
    'libs/plugins/marketing/src/lib/components/campaign-report-card.tsx',
    'Two tables, neither of which grows with the audience. The populations ' +
      'table is one row per named part of the send — consented, ' +
      'grandfathered, withheld, suppressed — a fixed taxonomy. The links ' +
      'table is bounded by `CAMPAIGN_LINK_ROLLUP_MAX` (50), enforced at ' +
      'ROLLUP time rather than at read time, with anything past the cap ' +
      'counted and reported instead of dropped. A 50,000-recipient send and ' +
      'a 50-recipient one render the same number of rows.',
  ],
  [
    'apps/console/app/(app)/admin/revenue/page.tsx',
    'Attribution and earnings BREAKDOWNS — one row per traffic source, plan ' +
      'or refund cause. The cardinality is the taxonomy’s, not the traffic’s.',
  ],
  [
    'apps/console/app/(app)/admin/tax-return/page.tsx',
    'Form 01-114’s filing lines are fixed by the form, and the breakdowns ' +
      'beside them run one row per state or jurisdiction — the facilitated-' +
      'sales sources’ tables included, which are one row per liability ' +
      'bucket or buyer state, read under the return’s own row cap.',
  ],
  [
    'apps/console/components/staff-tax-own-sales-breakdown-card.component.tsx',
    'The tax return’s "Items 1–2 by source and state" card (AGL-4038): one ' +
      'row per kind of the operator’s own sales and jurisdiction, so it is ' +
      'bounded by the sales sources and the states sold into, read under the ' +
      'return’s own row cap, not by how many orders there were.',
  ],
  [
    'apps/console/components/server-config-card.component.tsx',
    'One row per declared configuration knob — a fixed set the server ships.',
  ],
  [
    'apps/console/components/staff-org-usage-table.component.tsx',
    'One row per month in a fixed window.',
  ],
  [
    'apps/console/components/staff-org-subscription-card.component.tsx',
    'One row per Stripe subscription of ONE workspace (AGL-3359) — one in ' +
      'the ordinary case, a handful in the fraud case the card exists for. ' +
      'The route reads at most 100 per lookup and reports it when Stripe ' +
      'says there are more, so a pager would page a list the read already ' +
      'bounded.',
  ],
  [
    'apps/console/components/theme-editor/theme-overrides-card.component.tsx',
    'One row per overridden theme token on one site, described from the ' +
      'theme’s own shape.',
  ],
  [
    'apps/console/app/(app)/[orgSlug]/hosts/[host]/templates/[templateId]/page.tsx',
    'The sibling PAGES of one starter bundle, bounded by what the bundle ' +
      'holds — the library that lists bundles is paged separately.',
  ],
  [
    'apps/console/app/(app)/admin/users/[uid]/page.tsx',
    'The two tables left here are one row per ORGANIZATION this account ' +
      'belongs to and one per legal document version it has accepted — both ' +
      'bounded by what the account IS rather than by what it has done. The ' +
      'audit trail, which was bounded by the latter, renders `ActivityTable`.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/product-editor-dialog.component.tsx',
    'One row per VARIANT of the single product being edited, and the variant ' +
      'set is the cross-product of the options this same dialog defines a few ' +
      'lines above the table. Its size is the author’s own choice, made on ' +
      'screen, and every row is an input the save reads — a page boundary ' +
      'would hide half a form from the submit that posts all of it.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/storefront-tax-summary-card.component.tsx',
    'One row per JURISDICTION inside one liability bucket, which is the same ' +
      'shape as the console’s revenue breakdowns: the cardinality belongs to ' +
      'the tax taxonomy a store sells into, not to how long it has traded.',
  ],
  /*========================================================================
   * Caught by the widened shape: a row built from a CAPPED READ, with no
   * footer. Everything below draws repeated rows and is still not a list.
   *=======================================================================*/
  [
    'apps/console/components/content/content-scope.context.tsx',
    'A provider. It reads collections, authors and screens to fill the ' +
      'content pickers its consumers render, opens the paged entries WINDOW ' +
      'that the collection page draws the footer for, and probes one slug at ' +
      'a time for the entry editor’s address check; it draws no list of its ' +
      'own.',
  ],
  [
    'apps/console/components/document-preview.component.tsx',
    'One document, previewed. The rows are that document’s runtime fields ' +
      'and its format options — bounded by the document, not by the account.',
  ],
  [
    'apps/console/components/error-screens-card.component.tsx',
    'One row per declared error slot (`HOST_ERROR_SCREEN_SLOTS`), which is a ' +
      'fixed vocabulary the product ships. The capped `screens` read behind ' +
      'it fills each slot’s picker rather than the rows themselves.',
  ],
  [
    'apps/console/components/interaction-builder-dialog.component.tsx',
    'A picker dialog: screens, and the records a plugin-declared step ' +
      'picks, are read as the OPTIONS an interaction can be bound to, which ' +
      'is a lookup and not a surface a reader scans — the same line the ' +
      'ordering guard draws.',
  ],
  [
    'libs/plugins/inbox/src/lib/components/inbox-glance-card.component.tsx',
    'The dashboard inbox preview: three rows over a four-document read, ' +
      'where the fourth is the probe that lets the card say the rest are in ' +
      'the Inbox. The Inbox page owns the paged list and the header links ' +
      'to it — the same reading as the site-users preview below.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/newest-site-users-card.component.tsx',
    'A dashboard preview at `limit(5)` with a View all link to the paged ' +
      'list. Five rows chosen to be five, not a window that got cut short. ' +
      'It moved into the commerce package when the dashboard cards became ' +
      'registered widgets (AGL-433); the reading is unchanged.',
  ],
  [
    'apps/console/components/media/media-library.component.tsx',
    'The DAM grid, already exempt and already explained: it reads down ' +
      'one cursor that its Grid and List views share (AGL-3327), so "how ' +
      'many pages" is not a question it answers. Named here too because ' +
      'the widened shape reaches it.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/commerce-analytics-card.component.tsx',
    'Revenue and conversion BREAKDOWNS — a row per period, channel or ' +
      'status. A metric computed from a capped window is its own defect and ' +
      'not this one; a pager over four summary rows would answer nothing.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/commerce-glance-card.component.tsx',
    'The storefront glance: a handful of headline figures with a row each. ' +
      'The cardinality is the set of figures, which the card declares.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/local-delivery-settings-card.component.tsx',
    'Configuration: a row per delivery zone, kept to `LOCAL_DELIVERY_ZONES_MAX` ' +
      '(20) by the normalizer that saves them (AGL-3624). The capped read is ' +
      'the location picker, a lookup of the same `limit(25)` locations the ' +
      'Inventory locations card lists.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/locations-card.component.tsx',
    'One row per inventory location, and the plan bands are 1 / 1 / 2 / 4 / ' +
      '6 against a `limit(25)` window — the ceiling is four times the largest ' +
      'band, so the second page is empty on every plan that exists.',
  ],
  [
    'libs/plugins/commerce/src/lib/components/console/registers-card.component.tsx',
    'One row per POS register, bands 0 / 0 / 1 / 2 under the same `limit(25)`. ' +
      'Bounded by what the plan sells, not by how long the store has traded.',
  ],
  [
    'libs/plugins/logic/src/lib/components/host-reference-health-card.component.tsx',
    'A diagnostic: one row per BROKEN reference found across a fixed set of ' +
      'collections. A healthy site renders none, and a site with hundreds ' +
      'has a bigger problem than a pager would solve.',
  ],
  [
    'libs/plugins/marketing/src/lib/components/host-marketing-summary-card.component.tsx',
    'A summary card — overlays, campaigns and experiments counted into one ' +
      'row each, as a link to the surface that lists them properly.',
  ],
  [
    'libs/plugins/marketplace/src/lib/components/listing-content.component.tsx',
    'Registered as a WIDGET (`widgetId: marketplace-listing-content`), not a ' +
      'console page: it renders one listing’s own content — its versions, ' +
      'its screenshots, its install targets — inside whatever embeds it.',
  ],
  [
    'libs/plugins/workflows/src/lib/components/host-webhooks-card.component.tsx',
    'One row per inbound webhook, and `WEBHOOK_MAX_PER_HOST` is 5 while the ' +
      'listener reads 20. The cap is enforced server-side in ' +
      '`/api/hosts/resources`, so the window is four times a bound that ' +
      'cannot be exceeded and the second page can never exist.',
  ],
  [
    'libs/plugins/workflows/src/lib/components/org-site-automation-list.component.tsx',
    'An INDEX of where each site’s workflows, actions and webhooks are, on ' +
      'the org hub (AGL-3302): ten rows per site under a probe row that says ' +
      'the site has more and links into that site’s own hub, where the full ' +
      'list is paged. The sites are capped and folded behind "Show N more ' +
      'sites", so a page boundary would cut one site’s rows from its name.',
  ],
  [
    'libs/plugins/workflows/src/lib/components/site-org-automations-panel.component.tsx',
    'One row per org automation the organization places on this site ' +
      '(AGL-3302), bounded by `ORG_AUTOMATIONS_MAX` for the whole organization ' +
      'and read whole, so there is no second page. The paged list is the org ' +
      'hub’s own.',
  ],
  [
    'libs/plugins/marketing/src/lib/components/host-overlays-card.component.tsx',
    'A PRECEDENCE list: the first enabled overlay of each kind is the one a ' +
      'visitor sees, and the arrows reorder by swapping `order` with the ' +
      'ADJACENT row — so a page boundary separates a row from the neighbor it ' +
      'would trade places with and the eleventh overlay could never be moved ' +
      'into tenth. Ceilinged and ordered instead, with a probe, exactly like ' +
      'the console’s screen tree and starter bundles.',
  ],
  [
    'libs/plugins/crm/src/lib/components/add-to-list-dialog.tsx',
    'The audience PICKER behind "Add to list" (AGL-2603): the org’s ' +
      'lists read under `AUDIENCE_PICKER_LIMIT` for a select, not a view ' +
      '— the reader chooses one and the dialog closes. It maps options, ' +
      'which is why the detector sees it; a pager under a select would ' +
      'page the choices a person has to scan anyway.',
  ],
  [
    'libs/plugins/crm/src/lib/components/deal-products-card.tsx',
    'A deal’s LINE ITEMS (AGL-2620): rows stored on the deal document ' +
      'itself and bounded there by `DEAL_LINE_ITEMS_MAX` (50) — the card ' +
      'refuses a further line at the cap and says so. The bound is what ' +
      'one sale can carry, not how long the account has existed, and the ' +
      'row under the items is the deal’s amount, their sum.',
  ],
  [
    'libs/plugins/crm/src/lib/components/reports/forecast-card.tsx',
    'An AGGREGATE table in a report (AGL-2620): the open pipeline by ' +
      'close month, one row per month found in a read capped at ' +
      '`OPEN_DEAL_CEILING` that the card discloses, sharing the Pipeline ' +
      'card’s cache. The rows are sums by month, not documents; a pager ' +
      'would offer to page a grouping whose size is the calendar’s.',
  ],
  [
    'libs/plugins/crm/src/lib/components/lead-surfaces-note.tsx',
    'The Leads section’s CAPTION naming which surfaces file a lead ' +
      '(AGL-2612): the site’s forms read one past `LEAD_SURFACE_FORMS_WINDOW` ' +
      'and rendered as a sentence of links with a switch beside the ones ' +
      'that could route, "and possibly more" when the window is full. A ' +
      'sentence is not a table; the paged list of forms is the Forms ' +
      'plugin’s own.',
  ],
  [
    'libs/plugins/crm/src/lib/components/crm-tasks-due-card.tsx',
    'The dashboard GLANCE at the reader’s own tasks (AGL-2599): two ' +
      'counts and the next `NEXT_UP` due, read under `MY_TASKS_WINDOW` ' +
      'and sliced, with "View all" opening the Tasks section — which is ' +
      'the paged list. A card on the front page that paged would be the ' +
      'section twice.',
  ],
  [
    'libs/plugins/crm/src/lib/components/recipes-card.tsx',
    'The organization’s automation RECIPE catalog (AGL-2639) — one row per ' +
      'recipe in `CRM_ACTION_RECIPES`, a constant the plugin ships, each ' +
      'naming the sites of the org it is installed on as the status route ' +
      'answered. The count is the catalog’s, not the account’s: no query ' +
      'feeds the rows, and a pager would offer to page a list the reader ' +
      'can see in full.',
  ],
  [
    'libs/plugins/crm/src/lib/components/deal-edit-drawer.tsx',
    'The contact and company SEARCH pickers inside the New deal drawer ' +
      '(AGL-2598): bounded reads (`CONTACT_WINDOW`, `COMPANY_MATCHES`) ' +
      'that narrow as the reader types and close on a choice. A pager ' +
      'under a search box pages what the box already filters.',
  ],
  [
    'libs/plugins/crm/src/lib/components/reports/pipeline-card.tsx',
    'A TOP-N table in a report (AGL-2604): the open deals read one past ' +
      '`OPEN_DEAL_CEILING`, summed for the tiles, and the largest ' +
      '`TOP_DEALS` shown by amount. A ranking is bounded by the rank it ' +
      'shows, and the card says when the ceiling was reached; the whole ' +
      'pipeline is the Deals section’s paged table.',
  ],
  [
    'libs/plugins/crm/src/lib/components/reports/tasks-card.tsx',
    'An AGGREGATE table in a report (AGL-2604): open tasks per ' +
      'assignee, one row per person up to `ASSIGNEE_NAME_CEILING`, ' +
      'computed from a read capped at `OPEN_TASK_CEILING` that the card ' +
      'discloses. The rows are counts by group, not documents; the ' +
      'documents are the Tasks section’s paged list.',
  ],
  [
    'libs/plugins/crm/src/lib/components/reports/activity-card.tsx',
    'An AGGREGATE table in a report (AGL-2624): activities per ' +
      'teammate, one row per person, grouped from reads capped at ' +
      '`ACTIVITY_CEILING` and `TASK_DONE_CEILING` that the card discloses ' +
      'beside its export. The rows are counts by group, not documents; ' +
      'the documents are each record’s own timeline.',
  ],
  [
    'libs/plugins/crm/src/lib/components/reports/source-conversion-card.tsx',
    'An AGGREGATE table in a report (AGL-2624): the period’s contacts ' +
      'by capture source, one row per source found in a read capped at ' +
      '`CONTACT_CEILING` that the card discloses. The rows are counts by ' +
      'source, not documents; the people are the Contacts section’s paged ' +
      'table.',
  ],
  [
    'libs/plugins/crm/src/lib/components/reports/lead-source-card.tsx',
    'An AGGREGATE table in a report (AGL-3511): the period’s leads by ' +
      'lead source and by direction, one row per value found in the Lead ' +
      'funnel’s own read, capped at `LEAD_CEILING` that the card ' +
      'discloses. The rows are counts by value, not documents; the leads ' +
      'are the Leads section’s paged table.',
  ],
  [
    'libs/plugins/crm/src/lib/components/contact-duplicates-card.tsx',
    'A record’s LIKELY DUPLICATES (AGL-2625): the contacts sharing the ' +
      'record’s name, read under `CONTACT_DUPLICATES_LIMIT` on a button ' +
      'press and kept only where a phone or company matches too. A short ' +
      'list to act on — "Merge into this record" opens the merge dialog on ' +
      'the pick — not a view; a page of near-duplicates would be a list ' +
      'nobody merges by hand.',
  ],
  [
    'libs/plugins/crm/src/lib/components/contact-merge-dialog.tsx',
    'The merge dialog (AGL-2625): the SEARCH for the other record — ' +
      'bounded by `SEARCH_LIMIT`, narrowed as the reader types and closed ' +
      'on a choice — and the preview beneath it, one row per FIELD of the ' +
      'two records being folded, which is the schema and not a collection. ' +
      'A pager under a search box pages what the box already filters.',
  ],
  [
    'libs/plugins/ai/src/lib/components/ai-site-batch-card.component.tsx',
    'The agency batch\u2019s picker (AGL-2911): one row per site the ' +
      'organization\u2019s Sites page already resolved for this reader, ' +
      'held as that list moves. It mirrors the page\u2019s own list rather ' +
      'than reading a collection of its own, so the footer belongs to the ' +
      'page beneath it; a site the reader cannot use never reaches the ' +
      'card, and the batch door refuses it again in any case.',
  ],
  [
    'libs/plugins/ai/src/lib/components/member-ai-usage-card.component.tsx',
    'One member’s AI usage (AGL-2928): exactly two month rows, this ' +
      'month and last, requested at `limit: 2`, and beneath them one row ' +
      'per site that member generated on in those months, bounded by the ' +
      'workspace’s sites.',
  ],
  [
    'libs/plugins/ai/src/lib/components/staff-org-ai-card.component.tsx',
    'The month’s tokens by KIND (AGL-2937): one row per kind of request ' +
      'the plugin makes — a page, a theme, an answer — read off the one ' +
      'month document’s `kinds` map, so the count is bounded by what the ' +
      'plugin can be asked to do, not by the org’s traffic. The recent ' +
      'jobs and the dearest members beside it are record lists in the ' +
      'shared grid, which draws their footer (AGL-3045).',
  ],
  [
    'libs/plugins/ai/src/lib/components/ai-products-proposals.component.tsx',
    'One products job\u2019s proposals (AGL-2916): copy for at most ' +
      '`AI_PRODUCTS_BULK_MAX` saved products, a catalog of six to twelve ' +
      'draft products, or a brief\u2019s categories and at most five ' +
      'discounts. Each table holds one job\u2019s answer, bounded by the job ' +
      'rather than a collection that grows, and the products hub\u2019s own ' +
      'catalog table beneath it keeps the footer.',
  ],
  [
    'libs/plugins/ai/src/lib/components/ai-theme-proposal-card.component.tsx',
    'One theme PROPOSAL, read back as the change it would make (AGL-2938): ' +
      'a row per control it sets — the editor’s color controls in each ' +
      'scheme and its few type, shape, spacing and navigation controls — ' +
      'and at most `AI_THEME_TOOL_MAX_COMPONENT_LEAVES` (40) component ' +
      'leaves, the ceilings the theme tool holds an answer to before it ' +
      'becomes a proposal. The count is bounded by the editor’s controls, ' +
      'not by anything a site accumulates, and the recent proposals above ' +
      'it are the last `RECENT_PROPOSALS_SHOWN` (3).',
  ],
  [
    'libs/plugins/ai/src/lib/components/ai-site-memory-card.component.tsx',
    'What Aglyn AI learned on one site (AGL-3661): the preferences the ' +
      'applied edits taught it, read at `limit(AI_SITE_MEMORY_MAX * 2)` ' +
      'and kept to `AI_SITE_MEMORY_MAX` (12) by the writer. Bounded by the ' +
      'memory\u2019s own cap, not by anything the site accumulates.',
  ],
  [
    'libs/plugins/outreach/src/lib/components/sequence-report-card.tsx',
    'The LINK ROLLUP for one sequence (AGL-3239): a row per destination '
      + 'followed, capped server-side at `CAMPAIGN_LINK_ROLLUP_MAX` before it '
      + 'ever reaches the card. It is a top-N report rather than a list '
      + 'anybody pages through, and it does not hide what it left out — the '
      + 'caption under it counts the clicks that went to destinations past '
      + 'the ones listed, which is the thing a footer would otherwise be '
      + 'there to admit.',
  ],
]

/**
 * A real list that still owes a footer, and what stands in the way today.
 *
 * Listed rather than skipped, and listed even where this pass could not fix
 * it: a guard that omits what it cannot fix today is exactly how this became
 * a dozen surfaces found one at a time. The list may shrink. It may not grow
 * without someone writing a reason next to the addition.
 */
const OWES_A_FOOTER: Array<[string, string]> = [
  [
    // The invoice table moved to its own section when billing was split
    // (AGL-2501). Same table, same reason, same scope decision — only the file
    // it lives in changed.
    'apps/console/app/(app)/[orgSlug]/billing/(sections)/invoices/page.tsx',
    'Invoices, one per month forever. Billing is out of this pass’s scope.',
  ],
  [
    'apps/console/app/(app)/[orgSlug]/hosts/[host]/components/[componentId]/page.tsx',
    'Version history, `limit(100)` unordered and sorted by `createdAt` in the ' +
      'browser. The ORDERING TRAP that blocked this is now closed: the ' +
      'importer stamps `createdAt` on every restored document (AGL-3196), so ' +
      '`orderBy(\'createdAt\')` no longer hides a version restored from a ' +
      'bundle — measured at the time as 0 of 248 screen versions in the ' +
      'estate missing the field. The screen view page was paged on that ' +
      'basis and came off this list. What is left here is the work itself.',
  ],
  [
    'apps/console/app/(app)/[orgSlug]/hosts/[host]/layouts/[layoutId]/page.tsx',
    'The same version history, the same block.',
  ],
  [
    'libs/plugins/forms/src/lib/components/form-detail-card.tsx',
    'The same version history, the same block — a form versions exactly as a ' +
      'component does and reads its versions the same unordered way.',
  ],
  [
    'apps/console/components/besigner-versions.component.tsx',
    'The same version history, the same block.',
  ],
  [
    'libs/plugins/ai/src/lib/components/assist-signals-page.component.tsx',
    'Mined signal rows, which grow with usage. Another agent owns this file.',
  ],
  [
    'apps/console/app/(app)/admin/orgs/[orgId]/page.tsx',
    'An organization’s invoices, one per month forever.',
  ],
  [
    'apps/console/components/org-sso-card.component.tsx',
    'The accounts a domain claim would move. A large customer’s domain is ' +
      'not a bounded preview.',
  ],
  /*========================================================================
   * The widened shape's own tranche: real lists, still footerless, each with
   * what stands in the way TODAY. Listed even where this pass could not fix
   * them — a guard that omits what it cannot fix is how this became three
   * rounds of somebody finding these by hand.
   *=======================================================================*/
  [
    'apps/console/components/billing/billing-usage-history.component.tsx',
    'Metered usage, one row per period forever. Billing is held by another ' +
      'agent’s split of that page; the classification is not why it is ' +
      'untouched.',
  ],
  [
    'libs/plugins/bookings/src/lib/components/bookings-console-page.tsx',
    'Bookings, which grow with every reservation. A plugin PAGE SHELL, ' +
      'being converted to routed sections by another agent — the list lives ' +
      'in the shell here rather than in a card, so it cannot be paged ' +
      'without editing across that work.',
  ],
  [
    'libs/plugins/marketplace/src/lib/components/host-plugins-card.component.tsx',
    'Installed plugins, per site and per org, both unordered `limit(50)`. ' +
      'Bounded by the marketplace rather than by the account, but the ' +
      'marketplace is the thing that grows.',
  ],
]

describe('a table with rows under it has a footer under those (AGL-2501)', () => {
  it('THE CONTROL: the detector fires on a <Table> with no footer', () => {
    // The assertion this whole block turns on. The previous guards looked for
    // a pager, and a table that never had one matched nothing — so the spec
    // passed by asking the wrong question, which is how twelve of these
    // shipped.
    expect(
      unpaginatedTable(`
        <Table><TableBody>{rows.map((row) => (<TableRow key={row.id} />))}</TableBody></Table>
      `),
    ).toBe(true)
    // The same table in its scroll box is the same table with no footer.
    expect(
      unpaginatedTable(`
        <ScrollTable><TableBody>{rows.map((row) => (<TableRow key={row.id} />))}</TableBody></ScrollTable>
      `),
    ).toBe(true)
    // A grid whose own footer was switched off and given nothing in its place.
    expect(unpaginatedTable(`<ListTable rows={rows} hideFooter />`)).toBe(true)
    /*
     * And a card that caps its read through the SHARED builders, which is
     * the spelling every conversion in this arc leaves behind. The word
     * `limit` lives inside `collectionPage`/`collectionCeiling` now, so a
     * detector that only knew the literal went blind to a surface at exactly
     * the moment it was half-fixed — capped correctly, still footerless, and
     * no longer visible to the check that would have said so.
     */
    expect(
      unpaginatedTable(`
        const rows = collectionCeiling(collection(db, 'reviews'), 200)
        return rows.map((row) => (<Stack key={row.$id} />))
      `),
    ).toBe(true)
    expect(
      unpaginatedTable(`
        const rows = collectionPage(collection(db, 'suppliers'), pageLimit)
        return rows.map((row) => (<Stack key={row.$id} />))
      `),
    ).toBe(true)
  })

  it('THE CONTROL: it does not fire when a footer IS present', () => {
    // A check that fired on everything would make the classification below a
    // list of every file in the console, which is no classification at all.
    expect(
      unpaginatedTable(`
        <Table><TableBody>{rows.map((row) => (<TableRow key={row.id} />))}</TableBody></Table>
        <ListPagination page={0} pageSize={10} rowCount={rows.length} />
      `),
    ).toBe(false)
    // The staff wrapper counts: it is `ListPagination` with the page size
    // fixed by the route behind it.
    expect(
      unpaginatedTable(`<ListTable rows={rows} hideFooter /><StaffListPagination page={0} />`),
    ).toBe(false)
    // A table of static content maps nothing into itself.
    expect(
      unpaginatedTable(`<Table><TableBody><TableRow><TableCell>One</TableCell></TableRow></TableBody></Table>`),
    ).toBe(false)
  })

  it('THE CONTROL: the walk reaches both the pages and the components', () => {
    // Scoping this walk to one directory is what let three separate sweeps
    // each miss what the others had not reached.
    const found = tablesWithoutFooters()
    expect(found.some((path) => path.startsWith('apps/console/app/'))).toBe(true)
    expect(
      found.some((path) => path.startsWith('apps/console/components/')),
    ).toBe(true)
  })

  it('every unpaginated table is classified', () => {
    const classified = new Set([
      ...NOT_A_LIST.map(([path]) => path),
      ...OWES_A_FOOTER.map(([path]) => path),
    ])
    const unclassified = tablesWithoutFooters().filter(
      (path) => !classified.has(path),
    )
    expect(unclassified).toEqual([])
  })

  it('every classification still describes a real file', () => {
    // A stale entry silently widens the exemption, and an entry for a file
    // that has since been paged makes the owed list read as longer than it is.
    const found = new Set(tablesWithoutFooters())
    for (const [path, reason] of [...NOT_A_LIST, ...OWES_A_FOOTER]) {
      expect({ path, found: found.has(path) }).toEqual({ path, found: true })
      expect(reason.length).toBeGreaterThan(30)
    }
  })

  it('THE CONTROL: the walk reaches the PLUGIN trees too', () => {
    // The narrowing this widening exists to prevent, and the one that let a
    // sweep report itself complete: every check above walked `apps/console`
    // and stopped, so twenty-five plugin lists — the inbox, the suppression
    // list, the stock ledger — sat outside a guard whose name says it covers
    // a table with rows under it. A walk that lost the plugins would pass
    // every assertion below by never looking at them.
    const found = tablesWithoutFooters()
    expect(found.some((path) => path.startsWith('libs/plugins/'))).toBe(true)
    // And it reaches more than the one plugin that happens to be classified
    // today, or the guard narrows back the moment that file is converted.
    const plugins = new Set(
      pluginComponentFiles().map(
        (path) => path.replace(`${REPO}/`, '').split('/')[2],
      ),
    )
    expect(plugins.size).toBeGreaterThan(4)
  })

  it('the owed list only ever shrinks', () => {
    // A ratchet. Converting one of these means lowering the number with it;
    // adding a surface to the list means raising it, which is a change a
    // reviewer sees rather than a line lost in a diff.
    // 15 since a form became a designable document: its detail page carries
    // the same version history the component and layout ones do, read the
    // same unordered way, and is blocked on the same `createdAt` audit.
    // 17 since the CRM grew companies and leads (AGL-2597, AGL-2608): the
    // contacts at one company are read under a bound with the server's count
    // beside them, and a site's leads as one window filtered by a status the
    // capture door never stamps — each says when it was cut short, neither
    // can turn a page yet. Both are named so the debt is visible, not so it
    // is excused.
    //
    // 15 since both paid (AGL-2614): the company's contacts take the paged
    // reader, with the server aggregate as the footer's count, and the leads
    // page their filtered window in memory the way the workspace pickers
    // page theirs — the window cannot be re-keyed by a status the capture
    // door never writes, but a slice of it can be turned.
    //
    // 14 since a screen's version history paid (AGL-3196). It was blocked on
    // the same `createdAt` audit as the other four version histories, and that
    // audit is what happened: the importer never stamped `createdAt`, which is
    // the whole reason `orderBy('createdAt')` could drop a restored version.
    // It stamps one now, so the query is ordered and the cap is a cap on that
    // order rather than on document-id order. The other four are unblocked by
    // the same change and remain listed, because being able to do the work is
    // not doing it.
    //
    // 13 since the staff CSP report became a paged grid (AGL-3317): it drew
    // the first 100 violations and dropped the rest, and now pages them all
    // under the grid's own footer.
    //
    // 12 since the till's product grid left the register page for its own
    // component (AGL-3607). The entry asked for a search-first grid rather
    // than a footer, and that is the grid it is: a typed name narrows the
    // query to the whole catalog, and a scan reads one product by barcode.
    //
    // 11 since an Inbox submission's replies left their table for the shared
    // ReplyThread (AGL-4207), which a quote's conversation uses too. It is a
    // thread, not a table, so this sweep no longer finds one to owe a footer.
    expect(OWES_A_FOOTER).toHaveLength(11)
    // 37 since a site's senders became a list the composer picks from: the
    // drawer that edits one carries a picker of teammates, and a picker's
    // option list is a lookup rather than a window a reader pages through.
    //
    // 36 since the staff margin surface arrived: one table is a fixed band
    // taxonomy, and the other is windowed by an explicit SCAN rather than by
    // a footer, because its rows cost four Firestore reads each.
    //
    // 35 since the Emails surface grew a page per message, per template and
    // per topic and an import drawer on an audience's own page, and since the
    // forms catalog joined them: `FORMS_MAX_PER_HOST` is a flat platform
    // ceiling of 50 enforced server-side, so that read's `limit(100)` already
    // exceeds the largest population that can exist. Every table on this list
    // is bounded by something other than the audience — a fixed taxonomy, a
    // rollup capped at WRITE time, a ceilinged window that says so, a
    // merchant's own vocabulary, or a readout of one act whose length does
    // not follow the size of the file it describes — which is the property
    // this list exists to record. Raised here deliberately rather than by a
    // walk that quietly stopped reaching a file.
    //
    // 38 since the besigner gained a Table ELEMENT (AGL-2543). It is the
    // first entry here that is not a console surface at all: its rows are
    // typed by an author into the attributes panel, so the map the detector
    // sees is over a parsed prop rather than over documents, and there is no
    // query behind it for a footer to page. Bounded by what somebody typed
    // is the strongest form of the property this list records.
    //
    // 39 since a contact gained custom fields (AGL-2601). The Fields section
    // is one row per definition the merchant declared — a merchant's own
    // vocabulary, like the topic catalog — and the read that fills it is
    // ceilinged at `CONTACT_FIELDS_MAX_PER_ORG` (100) on a collection with no
    // index, sorted in memory by a stored `order`. A pager under it would
    // page a settings table whose whole population is already on screen.
    //
    // 46 since the CRM grew its sections (AGL-2596 through AGL-2604): eight
    // more bounded surfaces — the audience picker, the company autocomplete,
    // the detach probe, the CSV preview, the dashboard glance, the deal
    // drawer's search pickers, and two report tables (a top-N and a
    // per-assignee aggregate) — each capped at its own constant and each a
    // control or a summary rather than a view of a collection. Minus one: the
    // contact list's drawer, whose interaction timeline was the row this list
    // once classified, is gone — the record page holds the timeline now, on
    // the load-more allowlist above.
    //
    // 47 since the Leads section says what creates a lead (AGL-2612): a
    // caption naming the site's lead-routed forms as links, read one past
    // `LEAD_SURFACE_FORMS_WINDOW` and owning up to the window in prose. A
    // sentence of links is not a view of a collection; the Forms plugin's
    // own list is the paged one.
    //
    // 46 since the company picker became an `Autocomplete` (AGL-2613): its
    // options are still one capped read, but they reach the field as the
    // control's own option list rather than as mapped row elements, so the
    // detector no longer sees a table there — the classification retires
    // with the surface it described, the way this guard is meant to shrink.
    //
    // 47 since the CRM's Settings gained owner assignment rules (AGL-2618):
    // a table of at most fifty rows the merchant wrote and ordered, read off
    // the org document under that cap — a policy, not a collection.
    //
    // 48 since the CRM v2.1 merges (AGL-2614): two entries retired with the
    // tables they described — the contacts import drawer is now a vocabulary
    // over the shared preview, and the company card's detach probe moved
    // into `model/company-delete.ts`, which is not a component — and three
    // arrived, each bounded by something other than the account's age: the
    // shared import preview (a local array), a deal's line items
    // (`DEAL_LINE_ITEMS_MAX` on the document), and the forecast by close
    // month (sums over a disclosed ceiling).
    //
    // 52 since the reports grew and a record learned to merge (AGL-2624,
    // AGL-2625): two more aggregate tables in the Reports section — activity
    // by teammate and conversion by source, each counts by group over a
    // disclosed ceiling — the likely-duplicates list a button reads under
    // `CONTACT_DUPLICATES_LIMIT` to act on, and the merge dialog's search
    // picker with its per-field preview of what the merge keeps.
    //
    // 53 since the org hub's Settings offers the automation RECIPE catalog
    // (AGL-2639): one row per recipe the plugin ships, naming the sites it is
    // installed on.
    //
    // 55 since the CRM learned to keep a letter and to offer a time
    // (AGL-2658, AGL-2660): the email templates a team saves, read whole
    // under its own limit and scanned at once, and the services picker
    // inside the booking-link dialog, which is dismissed as soon as one is
    // chosen. Neither is a view of a collection a customer grows.
    //
    // 57 since Aglyn AI gained its usage surfaces (AGL-2928, AGL-2930): one
    // member's two months with the sites beneath them, and the staff org
    // card's ten most recent jobs and ten dearest members, each capped by a
    // constant at the route.
    //
    // 58 since themes by AI (AGL-2938): one proposal read back as the change
    // it would make, a row per control it sets under the theme tool's own
    // ceilings — a readout of one act, bounded by the editor's controls.
    //
    // 59 since an agency can brief many sites at once (AGL-2911): the batch
    // picker's rows are the sites the organization's Sites page already
    // resolved for this reader, mirrored and kept as that list moves. It
    // opens no read of its own, so the footer it would need is the one the
    // page beneath it already has.
    //
    // 60 since commerce by AI (AGL-2916): one products job's proposals, the
    // copy for at most `AI_PRODUCTS_BULK_MAX` products, a catalog of six to
    // twelve drafts, or a brief's categories and at most five discounts —
    // one answer, bounded by the job that wrote it.
    //
    // 61 since A/B tests by AI (AGL-2914): the arms of one test, beside the
    // explanation written from them, so a reader can check the words against
    // the figures. An arm per variant and `AI_EXPERIMENT_MAX_VARIANTS` is 4,
    // so it cannot outgrow the test it belongs to — and comparing the arms at
    // a glance is the thing a footer would take away.
    //
    // 62 since notification settings left the feed (AGL-3226): the same six
    // notification categories, twice — once for the account and once for the
    // scope being overridden. The rows are a closed union, so a seventh can
    // only arrive by somebody adding a category, and the second table exists
    // to be read against the first.
    //
    // 63 since sequences count link clicks (AGL-3239): the destinations
    // followed in one sequence, capped at `CAMPAIGN_LINK_ROLLUP_MAX` server
    // side before the card ever sees them. A top-N report rather than a list
    // anybody pages through — and it already admits what it left out, in a
    // caption counting the clicks that went to destinations past the ones
    // listed, which is the disclosure a footer would otherwise be making.
    //
    // 64 is NOT a new table (AGL-3251). It is 62 SPLIT: the account-scope
    // half grew a row per notification type — so that a person can stop
    // hearing about one kind without silencing its six neighbors — and moved
    // into `notification-category-table.component.tsx`, leaving the scope
    // half where it was. Two entries for the two tables this console has
    // always drawn here, and the count of unpaginated tables is unchanged.
    //
    // ⚑ Worth knowing the next time this number moves for a refactor: the
    // ratchet counts FILES, not tables, so extracting a component splits one
    // entry into two and reads as growth. That is the honest record — both
    // files really do need classifying — but it is not the thing the ratchet
    // was built to catch, and an increment for this reason should say so
    // rather than borrowing the language of a new exemption.
    //
    // Still 64 after AGL-3267, and the two files are now BOTH components:
    // the scope half left the settings page as well, so that page's row was
    // dropped and `notification-scope-table.component.tsx` took its place.
    // One entry out, one in — the same two tables this console has always
    // drawn here.
    //
    // 65 after AGL-3298, and this one IS a new table: the lead source
    // picklist's values, a settings table capped at `CRM_PICKLIST_VALUES_MAX`
    // like the other CRM settings rows above it.
    //
    // 67 since org automations (AGL-3302): the org hub's index of every
    // site's workflows, actions and webhooks — ten rows per site under a
    // probe that links into the site's own paged list, over a capped and
    // folded set of sites — and the site hub's panel of the org automations
    // placed on it, bounded by the organization's cap and read whole.
    //
    // 68 since consent groups have an editor (AGL-3320), and this one IS a
    // new table: the org's declaration of which sites are one sender, read
    // off the org document, which cannot name more groups than half the
    // org's sites.
    //
    // 69 since staff can cancel a workspace's billing (AGL-3359), and this
    // one IS a new table: the workspace's Stripe subscriptions on the staff
    // org page, one in the ordinary case and read under a bound that says
    // when Stripe holds more.
    //
    // 68 since the CRM's field definitions joined the list table (AGL-3335):
    // the Fields section pages, sorts, filters and searches under the grid's
    // own footer, so its settings-table row retires.
    //
    // 69 since records can be shared between sites (AGL-3336), and this one
    // IS a new table: the organization's sharing rules, a settings table the
    // card caps at `CRM_SHARING_RULES_MAX` (20), like the other CRM settings
    // rows above it.
    //
    // 68 since the besigner's Parent page picker filters its options first
    // (AGL-3463): the detector no longer reads a list in the editor, whose
    // only mapped rows were picker options and node definitions, so its row
    // retires.
    //
    // 69 since Reports counts leads by lead source (AGL-3511), and this one
    // IS a new table: an aggregate by value over the Lead funnel's own
    // capped window, like the other report cards above it.
    //
    // 68 since the email list import moved onto the transfer wizard
    // (AGL-3529): its drawer, and the two bounded readouts it drew, are gone.
    //
    // 71 since the Import & export hub (AGL-3535), and these ARE new tables:
    // one package file's dry run and the edited items of one import's undo,
    // each bounded by that one file, and the hub's launch points.
    //
    // 70 since the CRM's imports moved onto the transfer wizard (AGL-3528):
    // the shared CSV import drawer, and its preview table, are gone.
    // 71 with a funnel's results by source (AGL-3605), bounded by the compute.
    //
    // 78 with Commerce v3's hardware and shipping cards (AGL-3607, AGL-3609,
    // AGL-3611, AGL-3612, AGL-3613, AGL-3619): devices per till, a site's
    // PIN holders, one return's lines, connection rows, six months of label
    // spend and one batch of ticked orders — each bounded by something other
    // than how long the store has traded. The two that were real lists, a
    // register's shifts and a webhook's deliveries, page instead.
    //
    // 79 with print on demand's costs per variant (AGL-3641): one imported
    // product's variants, which the store caps per product.
    // 80 with what Aglyn AI learned on one site (AGL-3661): its preferences,
    // capped by the memory's own `AI_SITE_MEMORY_MAX`.
    // 81 with local delivery's zones (AGL-3624), capped by its normalizer.
    // The pickup and delivery queue beside it is a real list, and pages.
    // 82 with the day totals' summary tables (AGL-4037): tenders, registers
    // and cashiers; its shifts table pages.
    // 83 with one workspace's card reader purchases (AGL-4038), capped at the
    // newest 50; the staff list of every workspace's orders pages.
    // 85 with the workspace's Domains page and one domain's DNS records
    // (AGL-4040): a workspace holds at most 25 names, and a zone is read whole.
    // 86 with the tax return's own-sales breakdown (AGL-4038): a row per kind
    // of the operator's own sales and jurisdiction, under the return's row cap.
    // 85 once the dataset schema dialog stopped drawing its fields as a table
    // (AGL-4047, the Data page's vertical tabs), so its entry went.
    // 86 with a site's event categories (AGL-4252), at most 30 per site.
    expect(NOT_A_LIST).toHaveLength(86)
  })
})

/**
 * A control that silently does nothing (AGL-2501).
 *
 * `filterMode="server"` hands the whole filter model to the caller and stops
 * the grid applying any of it. A list that answers only `quickFilterValues`
 * has therefore turned its per-column filter panel into a funnel that sets a
 * filter nobody reads and nothing applies — and an inert control does not
 * read as unsupported, it reads as the list being broken.
 *
 * Two honest ways out: give each filterable column a server predicate, or
 * turn the panel off. This asserts a list took one of them.
 *
 * The predicate route goes through `gridFilterRequest`, the shared reader.
 * Reading `model.items` by hand is what a list does just before it forgets
 * that `isEmpty` carries no value and so is skipped by any check that
 * requires one — which is how an operator ends up in the menu and never in a
 * request.
 */
/** The panel's items reach the list through the shared hook (AGL-3317). */
const READS_THROUGH_HOOK =
  /onFilterModelChange=\{gridFilter\.onFilterModelChange\}|\{\.\.\.\w+\.gridProps\}/

describe('server-filtered lists do not offer a dead filter panel', () => {
  const serverFiltered = tsxFilesUnder(join(REPO, 'apps', 'console'))
    .filter((path) => readFileSync(path, 'utf8').includes('filterMode="server"'))

  it('THE CONTROL: there is at least one such list to check', () => {
    // Otherwise every assertion below is vacuously true.
    expect(serverFiltered.length).toBeGreaterThan(0)
  })

  it('each one either disables the panel or reads the filter items', () => {
    const dead = serverFiltered
      .filter((path) => {
        const source = readFileSync(path, 'utf8')
        return (
          !source.includes('disableColumnFilter') &&
          !source.includes('gridFilterRequest') &&
          // The shared hook reads the items for it (AGL-3317).
          !READS_THROUGH_HOOK.test(source)
        )
      })
      .map((path) => path.replace(`${REPO}/`, ''))
    expect(dead).toEqual([])
  })

  /*
    The search box has the opposite default (AGL-2884). `ListTable` hides it on
    a server-filtered list, because most of them read only the column filter
    and the box would narrow nothing. A list whose handler DOES read
    `quickFilterValues` says so with `quickFilter`, or it loses a search its
    route answers.
  */
  const PASSES_QUICK_FILTER = /^\s*quickFilter(=\{true\})?\s*$/m
  /** The shared recipe's spread carries `quickFilter: true` itself. */
  const SPREADS_GRID_PROPS = /\{\.\.\.\w+\.gridProps\}/
  /** Reads the box: the raw model, or the shared hook's words (AGL-3317). */
  const READS_SEARCH = /quickFilterValues|\.searchWords\b/

  it('THE CONTROL: some server-filtered list reads the search box', () => {
    expect(PASSES_QUICK_FILTER.test('  filterMode="server"\n  quickFilter\n')).toBe(
      true,
    )
    expect(PASSES_QUICK_FILTER.test('(model.quickFilterValues ?? [])')).toBe(
      false,
    )
    expect(
      serverFiltered.some((path) => READS_SEARCH.test(readFileSync(path, 'utf8'))),
    ).toBe(true)
  })

  it('each one that reads the search box keeps it', () => {
    const lost = serverFiltered
      .filter((path) => {
        const source = readFileSync(path, 'utf8')
        return (
          READS_SEARCH.test(source) &&
          !PASSES_QUICK_FILTER.test(source) &&
          !SPREADS_GRID_PROPS.test(source)
        )
      })
      .map((path) => path.replace(`${REPO}/`, ''))
    expect(lost).toEqual([])
  })
})

/**
 * Every CRM list filters through the grid's own toolbar, by ONE path
 * (AGL-3313).
 *
 * The CRM lists live in the plugin, outside the console sweep above, and
 * each once grew its own filter controls — a status select, a search box, a
 * toggle, an "Add filter" builder — until Leads had five in a row that
 * pushed its create button off the card. They now hand the grid's Filters
 * panel and quick search to `useListGridFilter`, which binds them to the
 * saved view's clauses, and answer the clauses themselves. A list that
 * turned the panel off, or wired the model by hand, has left that path.
 */
describe('CRM lists filter through the grid, by the shared path', () => {
  const CRM = join(REPO, 'libs', 'plugins', 'crm', 'src', 'lib', 'components')
  const lists = tsxFilesUnder(CRM).filter((path) => {
    const source = readFileSync(path, 'utf8')
    return !path.endsWith('.spec.tsx') && source.includes('<ListTable')
  })

  it('THE CONTROL: finds the CRM lists', () => {
    expect(lists.map((path) => path.replace(`${CRM}/`, '')).sort()).toEqual([
      'companies-section.tsx',
      'contacts-section.tsx',
      'deals-section.tsx',
      // The field definitions joined the list table (AGL-3335).
      'fields-section.tsx',
      'leads-section.tsx',
      'tasks-section.tsx',
    ])
  })

  it('each one binds the panel with useListGridFilter and never turns it off', () => {
    const off = lists
      .filter((path) => {
        const source = readFileSync(path, 'utf8')
        return (
          source.includes('disableColumnFilter') ||
          !source.includes('useListGridFilter(') ||
          !source.includes('filterMode="server"') ||
          !source.includes('onFilterModelChange={gridFilter.onFilterModelChange}')
        )
      })
      .map((path) => path.replace(`${REPO}/`, ''))
    expect(off).toEqual([])
  })
})

/**
 * Every other list converted to the same path (AGL-3317), area by area.
 *
 * A converted list holds its clauses in `useListGridFilter`, hands the grid
 * the model with `filterMode="server"` so the grid never narrows a page on
 * its own, and answers the clauses on its query (AGL-3321; the hooks that
 * matched loaded rows are deleted). The file list grows with each area; one
 * that falls off the path, or turns the panel off, is red here.
 */
const GRID_FILTER_LISTS: readonly string[] = [
  // Sequences
  'libs/plugins/outreach/src/lib/components/sequences-section.tsx',
  'libs/plugins/outreach/src/lib/components/enrollments-table.tsx',
  'libs/plugins/outreach/src/lib/components/do-not-contact-domains.tsx',
  // Marketing
  'libs/plugins/marketing/src/lib/components/campaigns-card.tsx',
  'libs/plugins/marketing/src/lib/components/emails-list-card.tsx',
  'libs/plugins/marketing/src/lib/components/campaign-detail-card.tsx',
  'libs/plugins/marketing/src/lib/components/email-recipients-card.tsx',
  'libs/plugins/marketing/src/lib/components/host-experiments-card.component.tsx',
  // Email, forms, inbox
  'libs/plugins/email/src/lib/components/email-screens-card.tsx',
  'libs/plugins/email/src/lib/components/list-members-panel.tsx',
  'libs/plugins/email/src/lib/components/lists-card.tsx',
  'libs/plugins/email/src/lib/components/org-email-templates-card.tsx',
  'libs/plugins/email/src/lib/components/suppressions-card.tsx',
  'libs/plugins/forms/src/lib/components/host-forms-card.component.tsx',
  'libs/plugins/inbox/src/lib/components/contacts-card.component.tsx',
  'libs/plugins/inbox/src/lib/components/submissions-card.component.tsx',
  // Commerce, workflows, marketplace
  'libs/plugins/commerce/src/lib/components/console/host-orders-card.component.tsx',
  'libs/plugins/commerce/src/lib/components/console/products-hub-card.component.tsx',
  'libs/plugins/commerce/src/lib/components/console/stock-movements-card.component.tsx',
  'libs/plugins/workflows/src/lib/components/host-run-history-card.component.tsx',
  'libs/plugins/marketplace/src/lib/components/org-licences-panel.component.tsx',
  // Staff
  'apps/console/app/(app)/admin/coupons/page.tsx',
  'apps/console/app/(app)/admin/health/page.tsx',
  'apps/console/app/(app)/admin/margin-utilization/page.tsx',
  'apps/console/app/(app)/admin/media-quarantine/page.tsx',
  'apps/console/app/(app)/admin/orgs/page.tsx',
  'apps/console/app/(app)/admin/users/page.tsx',
  'apps/console/components/idempotency-claims-card.component.tsx',
  'apps/console/components/pending-erasures-card.component.tsx',
  'apps/console/components/staff-tax-findings-card.component.tsx',
  'apps/console/components/staff-user-email-history-card.component.tsx',
  // Site and team lists
  'apps/console/app/(app)/[orgSlug]/hosts/[host]/layouts/page.tsx',
  'apps/console/components/host-components-card.component.tsx',
  'apps/console/components/templates/host-templates-card.component.tsx',
  'apps/console/components/host-activity-table.component.tsx',
  'apps/console/components/site-accounts-card.component.tsx',
  'apps/console/components/content/collection-entries-page.component.tsx',
  'apps/console/components/org-members-card.component.tsx',
  'apps/console/app/(app)/[orgSlug]/billing/(sections)/invoices/page.tsx',
  // AGL-3321. The org Sites page is not here: it is a card view, and a
  // filter sweep never turns cards into a table (a855970ab). Its filters and
  // search are `ListFilterToolbar` over the cards (`sites-cards-filter.spec`).
  'apps/console/components/host-members-card.component.tsx',
  'libs/plugins/data/src/lib/components/host-datasets-card.component.tsx',
]

describe('converted lists filter through the grid, by the shared path (AGL-3317)', () => {
  it('THE CONTROL: every named list exists and renders a ListTable', () => {
    const missing = GRID_FILTER_LISTS.filter((path) => !read(path).includes('<ListTable'))
    expect(missing).toEqual([])
  })

  it('each one binds the panel through the shared hook and never turns it off', () => {
    const off = GRID_FILTER_LISTS.filter((path) => {
      const source = read(path)
      const bound =
        source.includes('useListGridFilter(') &&
        source.includes('filterMode="server"') &&
        source.includes('onFilterModelChange={gridFilter.onFilterModelChange}')
      return (
        source.includes('disableColumnFilter') || source.includes('quickFilter={false}') || !bound
      )
    })
    expect(off).toEqual([])
  })
})
