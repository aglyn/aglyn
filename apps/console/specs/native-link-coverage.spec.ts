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
 * The native apps open every console page a link can reach (AGL-4305).
 *
 * Everything in the web console is in the apps except the Besigner. This spec
 * enumerates the console URLs a person can be handed: every App Router page,
 * every plugin hub and section (site and workspace), every staff page, every
 * record kind's list, record and by-email address (what search, notifications
 * and AI hand out), every risk-notice action and the notification links the
 * functions send. Each is resolved through the TypeScript port of the native
 * matcher (`@aglyn/aglyn/app-utils/native-links`, the same grammar as
 * `DeepLinks.swift` and `DeepLinks.kt`) against `NATIVE_DEEP_LINKS`, the one
 * generated table both apps register from.
 *
 * A URL must open a native screen, the Besigner, or one of the shell's own
 * pages, and no link may be answered level by two routes with different
 * screens. The one exception is `native-link-coverage.allowlist.json`'s
 * `deliberate` list, which is the site's register tab (the register is the
 * Aglyn POS app) and nothing else: since lane 3b ported the last gaps (Business
 * phone, Design Studio and client build), there are no gaps and none may be
 * added. A new console page therefore fails here until it has a native screen
 * and a link to it, and the failure says what to add.
 *
 * Every native nav row and section whose console target is a path also has to
 * resolve to the screen the sidebar opens for it, so a link and a tap land on
 * the same place.
 */

import { readdirSync, readFileSync, statSync } from 'fs'
import { join, resolve } from 'path'
import {
  listConsoleNavItems,
  listConsoleOrgNavItems,
  listConsoleStaffPages,
  resetPluginServicesForTests,
} from '@aglyn/aglyn'
import { listPluginRecordRouteKinds, pluginRecordRoute } from '@aglyn/aglyn/plugin-manager/plugin-record-routes'
import {
  NATIVE_AUTH_LINK_SEGMENTS,
  NATIVE_WEB_ONLY_TOP_LEVEL_SEGMENTS,
} from '@aglyn/aglyn/app-utils/native-app-association'
import { resolveNativeLink, type NativeLinkRoute, type NativeLinkTarget } from '@aglyn/aglyn/app-utils/native-links'
import type { NativeNavManifest, NativeNavRow } from '@aglyn/aglyn/app-utils/native-nav'
import {
  resolveRiskActionHref,
  RISK_OWNER_ACTION_IDS,
  RISK_OWNER_ACTIONS,
  RISK_STAFF_ACTION_IDS,
  RISK_STAFF_ACTIONS,
} from '@aglyn/shared-util-email/risk-notice-catalog'
import { CONSOLE_PLUGIN_MANIFEST } from '../constants/plugins.client.generated'

const ROOT = resolve(__dirname, '../../..')
const APP = join(__dirname, '..', 'app')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const contracts = JSON.parse(read('libs/native/contracts/contracts.generated.json')) as {
  NATIVE_DEEP_LINKS: NativeLinkRoute[]
  NATIVE_NAV_MANIFEST: NativeNavManifest
}
const ROUTES = contracts.NATIVE_DEEP_LINKS

interface Allowlist {
  deliberate: Record<string, string>
}
const ALLOWLIST_PATH = 'apps/console/specs/native-link-coverage.allowlist.json'
const ALLOWLIST = JSON.parse(read(ALLOWLIST_PATH)) as Allowlist

/**
 * The only console URLs the Aglyn app leaves out on purpose. Changing this list is a product decision, made in this
 * file where a reviewer sees it, never by adding to the JSON alone.
 */
const DELIBERATE = ['/o/hosts/h/pos']

/** What a failure tells the author of a new console page to add. */
const HOW_TO_ADD = [
  'Each console URL above has no native screen. The apps hold everything in the web console except the Besigner',
  '(AGL-4305), so a new page ships with its native screen and a link to it:',
  '  - a plugin page: the screen in the plugin\'s src/ios and src/android (or a spec screen in its *.screens.json),',
  '    its path in NATIVE_NAV_LINKS in libs/plugins/<plugin>/src/lib/native-nav.ts (a spec screen may name it in',
  '    `links` instead), and the link id in the plugin\'s mobile.contributes.deepLinks in plugins.config.json;',
  '  - a core or staff page: the screen in libs/native/apple/Sources/AglynSite and libs/native/kotlin/site, and its',
  '    path in libs/aglyn/src/lib/app-utils/native-links.ts;',
  '  - a link two routes answer with different screens: make one path more specific, or point both at one screen.',
  'Then run `npm run generate:native-contracts` and `npm run generate:plugin-manifests`.',
  `${ALLOWLIST_PATH} takes no gaps: a page cannot be parked there.`,
].join('\n')

/** The workspace, site and record ids every enumerated URL is spelled with. */
const ORG = 'o'
const HOST = 'h'
const ID = 'ID1'
const SITE = `/${ORG}/hosts/${HOST}`

/**
 * The notification links the functions send whose shape no registry declares (`link:` in `apps/functions`), spelled
 * as a reader receives them. A new kind of notification link belongs here.
 */
const NOTIFICATION_LINKS = [
  `${SITE}`,
  `${SITE}?aiJob=${ID}`,
  `${SITE}/ai-jobs/${ID}`,
  `${SITE}/analytics`,
  `${SITE}/bookings`,
  `${SITE}/crm/contacts/${ID}`,
  `${SITE}/crm/deals/${ID}`,
  `${SITE}/crm/leads/${ID}`,
  `${SITE}/crm/tasks`,
  `${SITE}/inbox`,
  `${SITE}/products`,
  `${SITE}/products/notifications`,
  `${SITE}/products/orders`,
  `${SITE}/products/orders?order=${ID}`,
  `${SITE}/products/orders?quote=${ID}`,
  `${SITE}/products/pos?setUp=tapToPay`,
  `${SITE}/products/returns?return=${ID}`,
  `${SITE}/products/shipping`,
  `${SITE}/products/subscriptions?subscription=${ID}`,
  `${SITE}/products/taxes`,
  `/${ORG}/billing`,
  `/${ORG}/crm/tasks`,
  `/${ORG}/marketplace/payouts`,
  '/admin/abuse-reports',
  `/admin/abuse-reports?report=${ID}`,
  '/admin/emails',
  '/admin/hardware-orders',
  '/admin/health',
  '/admin/orgs',
  `/admin/orgs/${ID}`,
  `/admin/plugin-reviews/${ID}`,
  `/admin/support?ticketId=${ID}`,
]

/**
 * The detail pages a plugin hub reads from its own path (`detail[0]`) that no registry declares yet, so nothing else
 * here would reach them: a hub that gains one adds it here (or, better, a record route).
 */
const DETAIL_PAGES = [
  `${SITE}/crm/leads/${HOST}/${ID}`,
  `/${ORG}/crm/leads/${HOST}/${ID}`,
  `${SITE}/data/${ID}/records/${ID}`,
  `${SITE}/design-studio`,
  `${SITE}/emails/audiences/${ID}/edit`,
  `${SITE}/emails/messages/${ID}/edit`,
  `${SITE}/emails/topics/${ID}`,
  `${SITE}/marketing/conversions/${ID}`,
  `${SITE}/outreach/sequences/${ID}/enrollments/${ID}`,
  `${SITE}/products/settings`,
  `${SITE}/waivers/templates/${ID}`,
  `${SITE}/waivers/templates/new`,
  `/${ORG}/emails/sending/example.com`,
  `/${ORG}/emails/suppressions/${HOST}`,
  `/${ORG}/emails/topics/${ID}`,
  `/${ORG}/marketing/conversions/${ID}`,
  `/${ORG}/marketplace/publish/plugin`,
  `/${ORG}/marketplace/publisher/${ID}`,
]

/** Every App Router page, its groups dropped and its params filled. */
function appPages(): string[] {
  const out: string[] = []
  const walk = (dir: string, segments: string[]) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (!statSync(path).isDirectory()) {
        if (name === 'page.tsx') out.push(`/${segments.join('/')}`)
        continue
      }
      // The catch-alls and `/admin/[staffPage]` are the registries' to expand.
      if (name.startsWith('[...') || name.startsWith('[[...') || name === '[staffPage]') continue
      if (name.startsWith('(') && name.endsWith(')')) {
        walk(path, segments)
        continue
      }
      const value =
        name === '[orgSlug]' ? ORG : name === '[host]' ? HOST : name === '[documentSegment]' ? 'emails' : name
      walk(path, [...segments, value.startsWith('[') ? ID : value])
    }
  }
  walk(APP, [])
  const webOnly = new Set([...NATIVE_WEB_ONLY_TOP_LEVEL_SEGMENTS, ...NATIVE_AUTH_LINK_SEGMENTS, '%5Fmissing'])
  return out.filter((path) => !webOnly.has(path.split('/')[1] ?? ''))
}

/** The URLs a person can be handed, each with where it came from. */
function consoleUrls(): Map<string, string> {
  const urls = new Map<string, string>()
  const add = (url: string | null | undefined, from: string) => {
    if (url && url.startsWith('/') && !urls.has(url)) urls.set(url, from)
  }
  for (const page of appPages()) add(page, 'page')
  for (const item of listConsoleNavItems()) {
    add(`${SITE}${item.href}`, `site hub ${item.href}`)
    for (const section of item.sections ?? []) add(`${SITE}${item.href}/${section.id}`, `site section ${item.href}`)
  }
  for (const { navItem } of listConsoleOrgNavItems()) {
    add(`/${ORG}${navItem.href}`, `workspace hub ${navItem.href}`)
    for (const section of navItem.sections ?? []) {
      add(`/${ORG}${navItem.href}/${section.id}`, `workspace section ${navItem.href}`)
    }
  }
  for (const page of listConsoleStaffPages()) add(`/admin/${page.id}`, 'staff page')
  for (const { kind } of listPluginRecordRouteKinds()) {
    const route = pluginRecordRoute(kind)?.route
    if (!route) continue
    for (const context of [
      { orgSlug: ORG, host: HOST },
      { orgSlug: ORG, host: null },
    ]) {
      add(route.list(context), `record list ${kind}`)
      add(route.record(context, ID), `record ${kind}`)
      add(route.byEmail?.(context, 'a@example.com'), `record by email ${kind}`)
    }
  }
  // A risk notice's `/org/…` and `/{hostId}/…` reach the reader as `/{orgSlug}/…` and `/{orgSlug}/hosts/{site}/…`.
  const reader = (href: string | null) =>
    href
      ?.replace(/^\/org(\/|$)/, `/${ORG}$1`)
      .replace(new RegExp(`^/${HOST}(/|$)`), `${SITE}$1`)
  const params = { itemPath: `${SITE}/products`, noticeId: ID, hostId: HOST, reviewId: ID }
  for (const id of RISK_OWNER_ACTION_IDS) add(reader(resolveRiskActionHref(RISK_OWNER_ACTIONS[id], params)), `risk ${id}`)
  for (const id of RISK_STAFF_ACTION_IDS) add(reader(resolveRiskActionHref(RISK_STAFF_ACTIONS[id], params)), `risk ${id}`)
  for (const link of NOTIFICATION_LINKS) add(link, 'notification')
  for (const page of DETAIL_PAGES) add(page, 'detail page')
  return urls
}

/** What is wrong with where a URL opens, or null when it opens a native screen, the Besigner or a shell page. */
function miss(target: NativeLinkTarget): string | null {
  if (target.kind === 'unavailable') return `not in the app${target.over ? ` (over ${target.over})` : ''}`
  if (target.kind === 'screen' && target.ties.length > 0) {
    return `opens ${target.screen} or ${target.ties.map((route) => route.screen).join(', ')}`
  }
  return null
}

let urls: Map<string, string>

beforeAll(async () => {
  resetPluginServicesForTests()
  for (const entry of CONSOLE_PLUGIN_MANIFEST) {
    const register = (entry.register as Record<string, string> | undefined)?.console
    if (!register) continue
    const loaded = (await entry.load()) as Record<string, () => void>
    loaded[register]()
  }
  urls = consoleUrls()
}, 120_000)

describe('native link coverage', () => {
  it('enumerates every kind of console URL', () => {
    const from = new Set([...urls.values()].map((source) => source.split(' ')[0]))
    expect([...from].sort()).toEqual(['detail', 'notification', 'page', 'record', 'risk', 'site', 'staff', 'workspace'])
    expect(urls.size).toBeGreaterThan(250)
  })

  it('every console URL opens in the apps, but the site register', () => {
    const unexplained = [...urls]
      .map(([url, from]) => ({ url, from, why: miss(resolveNativeLink(url, ROUTES)) }))
      .filter((entry) => entry.why !== null && !(entry.url in ALLOWLIST.deliberate))
      .map((entry) => `  ${entry.url}  [${entry.from}] ${entry.why}`)
    if (unexplained.length) throw new Error(`${unexplained.join('\n')}\n\n${HOW_TO_ADD}`)
  })

  it('the allowlist is the site register alone, still a miss, with its reason', () => {
    expect(Object.keys(ALLOWLIST).sort()).toEqual(['about', 'deliberate'])
    expect(Object.keys(ALLOWLIST.deliberate).sort()).toEqual(DELIBERATE)
    expect(Object.values(ALLOWLIST.deliberate).filter((reason) => reason.trim().length < 10)).toEqual([])
    const stale = DELIBERATE.filter((url) => !urls.has(url) || miss(resolveNativeLink(url, ROUTES)) === null)
    expect(stale).toEqual([])
  })

  it('a console page with no native screen fails with what to add', () => {
    const page = `/${ORG}/a-page-the-apps-do-not-have`
    expect(miss(resolveNativeLink(page, ROUTES))).toMatch(/^not in the app/)
    expect(HOW_TO_ADD).toContain('NATIVE_NAV_LINKS')
    expect(HOW_TO_ADD).toContain('takes no gaps')
  })

  it('every native nav row and section with a console path opens the screen the sidebar does', () => {
    const consolePath = (ref: NativeNavRow['console'], scope: 'site' | 'workspace') =>
      ref.surface === 'hostPluginTab' || ref.surface === 'hostPluginSection'
        ? `${SITE}${ref.id}`
        : ref.surface === 'orgPluginTab' || ref.surface === 'orgPluginSection'
          ? `/${ORG}${ref.id}`
          : scope === 'site' && ref.id.startsWith('/')
            ? `${SITE}${ref.id}`
            : null
    const wrong: string[] = []
    for (const list of contracts.NATIVE_NAV_MANIFEST.lists) {
      const scope = list.id === 'site' || list.id === 'siteSettings' ? 'site' : 'workspace'
      for (const row of list.groups.flatMap((group) => group.rows)) {
        for (const place of [row, ...(row.sections ?? [])]) {
          const path = consolePath(place.console, scope)
          const screen = (place as { screen?: string }).screen
          if (!path || !screen || screen.startsWith('shell.')) continue
          const target = resolveNativeLink(path, ROUTES)
          const opens = target.kind === 'screen' ? target.screen : target.kind
          if (opens !== screen) wrong.push(`${list.id}/${row.id}: ${path} opens ${opens}, the sidebar ${screen}`)
        }
      }
    }
    expect(wrong).toEqual([])
  })

  it('the TypeScript matcher answers the shared nav-path cases as both apps do', () => {
    const fixture = JSON.parse(read('libs/native/contracts/nav-path-cases.json')) as {
      routes: Array<{ path: string; screen: string; scope?: NativeLinkRoute['scope'] }>
      cases: Array<{
        name: string
        expect: { area: { screen?: string } | null; pushed: Array<{ screen?: string }> }
        entries: Array<{ via: string; link: string }>
      }>
    }
    const routes: NativeLinkRoute[] = fixture.routes.map((route, index) => ({ plugin: 'fixture', id: `r${index}`, ...route }))
    const wrong: string[] = []
    for (const entry of fixture.cases) {
      const last = [entry.expect.area, ...entry.expect.pushed].filter((level) => level?.screen).pop()?.screen
      for (const { link } of entry.entries.filter((one) => one.via === 'link')) {
        const target = resolveNativeLink(link, routes)
        // The Besigner is a level of its own and a shell page is named by its screen.
        if (target.kind === 'besigner' || target.kind === 'unavailable') continue
        const opens = target.screen
        if (last && opens !== last) wrong.push(`${entry.name}: ${link} opens ${opens}, not ${last}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('a staff /admin opens Staff › Overview and a site Admin opens its General page', () => {
    expect(resolveNativeLink('/admin', ROUTES)).toMatchObject({ kind: 'screen', screen: 'core.staff.overview', ties: [] })
    expect(resolveNativeLink(`${SITE}/admin`, ROUTES)).toMatchObject({ kind: 'screen', screen: 'core.site.general' })
  })
})
