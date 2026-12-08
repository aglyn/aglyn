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
 * Every screen create STORES `deletedAt: null` (AGL-3321), swept across the
 * whole repo.
 *
 * A campaign's screens list leaves tombstones out on its query:
 * `deletedAt == null`. Firestore's equality matches only a document that
 * HOLDS the field, so a screen created without the stored null still opens,
 * still publishes and still lists everywhere else — and is missing from
 * every campaign it is filed under, which nobody would notice.
 *
 * The screen's list keys — the null among them — come from ONE helper,
 * `artifactCreateListKeys` (`libs/aglyn/src/lib/app-utils/artifact-list-keys.ts`),
 * and a script that cannot import it writes `deletedAt: null` itself. So:
 *
 *   - every file that CREATES screens is a door, named below, and its code
 *     calls the helper or writes the null;
 *   - every other file that names the `screens` collection beside a
 *     create-shaped write (`tx.create(`, `batch.set(`, `.doc(…).set(`,
 *     `merge: false`, …) is named as NOT creating screens, with the reason.
 *
 * A new file of that shape fails here until it is put in one list or the
 * other — which is the moment somebody has to answer whether it stamps.
 * The sweep is textual: a writer that reaches `screens` only through a
 * collection name held in a variable, in a file that never spells it, is
 * outside what it can see, which is why the doors are pinned by name too.
 */

import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(__dirname, '../../..')

/** The files that create screen documents, each of which must stamp. */
const DOORS = [
  // `POST /api/hosts/resources`: every console create (the screens page,
  // email designs, a page from a template).
  'apps/console/app/api/hosts/resources/route.ts',
  // A site import writes each bundled screen whole.
  'apps/console/app/api/hosts/import/route.ts',
  // Site creation, which writes the placeholder home page (AGL-3408).
  'apps/console/utils/server/provision-host.ts',
  // Duplicate, from the console, the AI tool and the page step.
  'libs/tenant/data/admin/src/lib/server/duplicate-resource.ts',
  // A site starter's pages, written onto the new site it provisions (AGL-4049).
  'libs/tenant/data/admin/src/lib/server/provision-starter.ts',
  // A page and its first version in one transaction, for the public API (AGL-4235).
  'libs/tenant/data/admin/src/lib/server/page-create.ts',
  'libs/plugins/marketplace/src/lib/server/install-email-starter.ts',
  'libs/plugins/ai/src/lib/jobs/ai-job-drafts.ts',
  'libs/plugins/email/src/lib/server-email-drafts.ts',
  // Scripts, which write the null themselves.
  'tools/scripts/backfill-artifacts-list-keys.mjs',
  'tools/scripts/seed-e2e.mjs',
  'tools/scripts/lib/seed-demo.mjs',
  'tools/scripts/seed-marketing-screens.mjs',
  // The managed landing page (AGL-3960): one page under Landing pages,
  // created beside its campaign and form.
  'tools/scripts/publish-managed-landing-page.mjs',
  'tools/e2e/capture-docs-shots.mjs',
  'tools/e2e/starter-root-wire.mjs',
  'tools/e2e/dam-replace-and-video.e2e.mjs',
]

/** Files the sweep's shape matches that write no screen document, and why. */
const NOT_SCREEN_CREATES: Readonly<Record<string, string>> = {
  'apps/console/app/api/hosts/collections/route.ts': 'creates collections; only updates a screen’s kind',
  'apps/console/app/api/hosts/versions/route.ts': 'creates versions under a screen, never the screen',
  'apps/console/utils/server/tenant-revalidate.ts':
    'reads the routing map to name a site’s pages; creates only publish outbox rows (AGL-4121)',
  'apps/console/constants/screen-publishing.ts': 'merge-sets the publish fields of a screen that exists',
  'libs/tenant/data/admin/src/lib/server/page-route-actions.ts':
    'merge-sets the publish fields of screens that exist, and moves, trashes or unpublishes them, for the native pages route and the API (AGL-3668, AGL-4235)',
  'apps/console/utils/server/page-security-hold.ts':
    'reads a held page’s screen and version; merge-sets the abuse report row (AGL-3450)',
  'libs/tenant/runtime/src/lib/apply-publish-schedule.ts':
    'unpublishes the placeholder home page, a screen that exists (AGL-3408)',
  'libs/plugins/marketplace/src/lib/server/admin-reviews.ts':
    'reads the pages stored in a site starter’s version so staff can review them; writes no screen (AGL-4049)',
  'libs/plugins/ai/src/lib/server/ai-seo-apply.ts': 'creates a version under a screen that exists',
  'libs/tenant/data/admin/src/lib/server/page-publish.ts':
    'merge-sets a page’s draft into the version that page points at and deletes the draft; creates only a publish outbox row and an activity row, and publishes the address of a page that exists through page-route-actions (AGL-4235)',
  'libs/tenant/data/admin/src/lib/server/page-seo-write.ts':
    'updates the seo map of a page that exists, in a transaction that returns missing rather than writing when the page is not there; creates only a publish outbox row (AGL-4235)',
  'libs/plugins/ai/src/lib/jobs/ai-empty-site-sweep.ts':
    'reads whether a site has any screens; writes its own sweep marker and the job\'s siteRemoved, never a screen (AGL-3936)',
  'libs/plugins/ai/src/lib/jobs/ai-job-privacy-step.ts':
    'reads the pages a privacy request names and updates the visibility of screens that exist; creates only a publish outbox row (AGL-4033)',
  'libs/plugins/ai/src/lib/jobs/ai-job-edit-step.ts':
    'creates a version under a page or layout that exists and updates its fields (AGL-3616)',
  'libs/plugins/ai/src/lib/jobs/ai-job-navigation-step.ts':
    'creates a version under a layout that exists; only reads screens to know what a menu may link (AGL-3728)',
  'libs/plugins/ai/src/lib/jobs/ai-site-publish.ts':
    'merge-sets the publish fields of screens the job wrote, and trashes the starter home; creates a layout version (AGL-3596)',
  'tools/scripts/publish-pricing-ai-tiers.mjs':
    'creates a version under the /pricing screen that exists and points the screen at it; the Site Care link it adds names the /managed screen that exists (AGL-3965)',
  'tools/scripts/publish-pricing-pooled-storage-row.mjs':
    'creates a version under the /pricing screen that exists and points the screen at it; creates only a publish outbox row beside it (AGL-2075)',
  'tools/scripts/republish-managed-landing-page.mjs':
    'creates a version under the /managed screen that exists and points the screen at it; reads the pages that play its films (AGL-3998)',
  'libs/plugins/redirects/src/lib/server/redirect-ai-writer.ts':
    'writes redirect rules; reads the host’s screens to refuse redirecting a published page (AGL-3745)',
  'libs/plugins/forms/src/lib/server/form-submit.ts':
    'writes submissions and counters; reads the page’s screen for the campaigns it is filed under (AGL-3461)',
  'libs/plugins/data/src/lib/server/dataset-site-move.ts':
    'copies a moving site’s datasets and records; reads the host’s screens map to name the pages that repeat over one (AGL-4260)',
  'libs/plugins/data/src/lib/record-pages/record-pages-route.ts':
    'writes a dataset’s record-page binding keyed by a template screen that exists (AGL-3475)',
  'apps/console/app/api/admin/retention-emails/route.ts':
    'writes the sent getting-started crossings onto users/{uid}; reads screens to tell own pages from starter ones (AGL-3692)',
  'libs/plugins/marketing/src/lib/server/campaign-manage.ts': 'creates campaigns and sends; reads a design screen',
  'libs/plugins/marketing/src/lib/server/campaign-send.ts': 'writes sends; reads a design screen',
  'libs/plugins/marketing/src/lib/transfer/campaigns-package.server.ts':
    'a package import creates campaigns and their draft sends; reads the email design screens they name (AGL-3535)',
  'libs/plugins/marketing/src/lib/components/host-experiments-card.component.tsx':
    'writes experiments through a batch; names the screen under test',
  'tools/e2e/ai-guided-start-local.e2e.mjs':
    'writes the owner’s legal acceptance and the workspace’s AI release flag; reads the screens the guided start built through the UI (AGL-3596)',
  'tools/e2e/besigner-editors.e2e.mjs': 'seeds components and templates; reads the seeded home screen',
  'tools/e2e/presence-two-session.e2e.mjs': 'seeds members and roles; reads the seeded home screen',
  'tools/e2e/save-as-template.e2e.mjs': 'seeds layouts, components and templates; reads screens',
  'tools/scripts/backfill-reconstructed-activity.mjs': 'writes activity entries about screens',
  'tools/scripts/backfill-scheme-dark.mjs': 'rewrites themes on hosts; updates artifacts that exist',
  'tools/scripts/backfill-theme-history.mjs': 'writes theme history; names screens in its rules fixture',
}

/** The collection, spelled as a literal. */
const SCREENS = /['"]screens['"]/
/** A write that can bring a document into existence. */
const CREATE_SHAPE =
  /\b(?:tx|transaction|batch|writer|bulkWriter)\.(?:create|set)\(|\.doc\([^)]*\)\s*\.(?:create|set)\(|merge:\s*false/
/** What a door writes: the helper's keys, or the null itself. */
const STAMPS = /artifactCreateListKeys\(|deletedAt:\s*null/

/**
 * The source without its comments, which describe the shapes this looks
 * for. Strings and template literals are stepped over whole, so a `//`
 * inside one is kept.
 */
function withoutComments(source: string): string {
  let out = ''
  let at = 0
  while (at < source.length) {
    const char = source[at]
    const next = source[at + 1]
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', at)
      at = end === -1 ? source.length : end
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', at + 2)
      at = end === -1 ? source.length : end + 2
    } else if (char === "'" || char === '"' || char === '`') {
      let end = at + 1
      while (end < source.length && source[end] !== char) end += source[end] === '\\' ? 2 : 1
      out += source.slice(at, end + 1)
      at = end + 1
    } else {
      out += char
      at += 1
    }
  }
  return out
}

/** Whether a file's code names the screens collection beside a create-shaped write. */
function mayCreateScreens(code: string): boolean {
  return SCREENS.test(code) && CREATE_SHAPE.test(code)
}

const code = (file: string) => withoutComments(readFileSync(join(REPO_ROOT, file), 'utf8'))

describe('AGL-3321 · every screen create stores deletedAt: null', () => {
  const candidates = (): string[] =>
    execSync('git ls-files "*.ts" "*.tsx" "*.mjs" "*.js" "*.cjs"', {
      cwd: REPO_ROOT,
      maxBuffer: 64 * 1024 * 1024,
    })
      .toString()
      .split('\n')
      .filter(Boolean)
      .filter((file) => !/\.(?:spec|test)\.[cm]?[jt]sx?$/.test(file))
      .filter((file) => !file.endsWith('.d.ts') && !file.startsWith('apps/docs/'))
      .filter((file) => mayCreateScreens(code(file)))

  it('stamps at every door', () => {
    const unstamped = DOORS.filter((file) => !STAMPS.test(code(file)))
    expect(unstamped).toEqual([])
  })

  it('knows every file that could create a screen: a door, or named as not one', () => {
    const unclassified = candidates().filter(
      (file) => !DOORS.includes(file) && !(file in NOT_SCREEN_CREATES),
    )
    expect(unclassified).toEqual([])
  })

  it('names nothing as not creating screens that no longer matches the sweep', () => {
    // A stale entry would excuse whatever file next takes its name.
    const found = new Set(candidates())
    expect(Object.keys(NOT_SCREEN_CREATES).filter((file) => !found.has(file))).toEqual([])
  })

  it('CONTROL: sees the create shapes, and not a read or a comment', () => {
    expect(mayCreateScreens("tx.create(hostRef.collection('screens').doc(id), data)")).toBe(true)
    expect(mayCreateScreens("await db.collection('screens').doc(id).set({ displayName })")).toBe(true)
    expect(mayCreateScreens("const name = 'screens'; batch.set(ref, doc)")).toBe(true)
    expect(mayCreateScreens("await hostRef.collection('screens').doc(id).get()")).toBe(false)
    expect(
      mayCreateScreens(withoutComments("// tx.create(hostRef.collection('screens').doc(id), data)")),
    ).toBe(false)
    expect(STAMPS.test("{ ...doc, ...artifactCreateListKeys('screens', doc) }")).toBe(true)
    expect(STAMPS.test('{ displayName, deletedAt: null }')).toBe(true)
    expect(STAMPS.test('{ displayName, deletedAt: Timestamp.now() }')).toBe(false)
  })
})
