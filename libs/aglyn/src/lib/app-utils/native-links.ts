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
 * The console paths the native apps answer with a screen of their own
 * (AGL-4305): one table, `NATIVE_DEEP_LINKS` in
 * `libs/native/contracts/contracts.generated.json`, which both apps register
 * from and `apps/console/specs/native-link-coverage.spec.ts` holds every
 * console URL to.
 *
 * It is assembled by `generate:native-contracts` from three halves:
 *
 * - the site platform's own links, below (`SITE_PLATFORM_LINKS`);
 * - each plugin's `NATIVE_NAV_LINKS`, in its `native-nav.ts`;
 * - every spec screen's `links` (`*.screens.json`, core and plugins), marked
 *   `spec`: a spec screen registers its own links as it loads.
 *
 * Also the matcher, a port of `DeepLinks.swift` / `DeepLinks.kt`, so a spec can
 * ask where a console URL goes in the apps without running them.
 *
 * No imports at all, so the native contracts read it.
 */

/**
 * The console scope a link is answered in when two links share a path: a
 * site's `/admin` (Site admin › General) and the staff console's `/admin`
 * (Staff › Overview). A link without one answers in every scope.
 */
export type NativeLinkScope = 'site' | 'workspace' | 'staff'

/** One console path pattern a native screen answers. */
export interface NativeLinkRoute {
  /** The plugin that registers it (`core` for the core spec screens, `site` for the site platform). */
  plugin: string
  /** The deep-link id the plugin's `mobile.contributes.deepLinks` declares. */
  id: string
  /**
   * The path after `/{orgSlug}` or `/{orgSlug}/hosts/{host}`: `:name` takes a
   * segment, `:name(a|b)` only those, `:name(!a|b)` any but those; a
   * `?key=:param` part needs that query key.
   */
  path: string
  /** The screen id it opens. */
  screen: string
  /** The scope it is preferred in when another link shares its path. */
  scope?: NativeLinkScope
  /** A spec screen's own link: registered by the spec, not from this table. */
  spec?: boolean
}

/** The site platform's links: Sites, Pages, Media, Setup, Theme, Content, components, layouts and templates. */
export const SITE_PLATFORM_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'site', id: 'site.sites-page', path: '/hosts', screen: 'site.sites' },
  { plugin: 'site', id: 'site.pages-page', path: '/screens', screen: 'site.pages' },
  { plugin: 'site', id: 'site.page-besigner-list', path: '/screens/list', screen: 'site.pages' },
  // `/{org}/media` (the workspace library) and `/{org}/hosts/{site}/media` both end in `/media`; the screen reads which
  // from the link's site.
  { plugin: 'site', id: 'site.media-page', path: '/media', screen: 'site.media' },
  { plugin: 'site', id: 'site.page-view', path: '/screens/:screenId/versions/:versionId/view', screen: 'site.pages' },
  // One page's own address opens Pages on that page (AGL-4215).
  { plugin: 'site', id: 'site.page-page', path: '/screens/:screenId', screen: 'site.pages' },
  // Components, layouts and templates: the lists and each one's details page; their `/versions/…/besigner` and
  // `/preview` pages stay the Besigner's.
  { plugin: 'site', id: 'site.components-page', path: '/components', screen: 'site.components' },
  { plugin: 'site', id: 'site.component-page', path: '/components/:id', screen: 'site.components' },
  { plugin: 'site', id: 'site.layouts-page', path: '/layouts', screen: 'site.layouts' },
  { plugin: 'site', id: 'site.layout-page', path: '/layouts/:id', screen: 'site.layouts' },
  { plugin: 'site', id: 'site.templates-page', path: '/templates', screen: 'site.templates' },
  { plugin: 'site', id: 'site.template-page', path: '/templates/:id', screen: 'site.templates' },
  { plugin: 'site', id: 'site.layouts-list-page', path: '/layouts/list', screen: 'site.layouts' },
  // Setup: its sections (`/setup/seo`, or the old `/setup?tab=hostSeo`), and the site's theme page, which is the Theme
  // section on its own.
  { plugin: 'site', id: 'site.setup-page', path: '/setup', screen: 'site.setup' },
  { plugin: 'site', id: 'site.setup-section-page', path: '/setup/:section', screen: 'site.setup' },
  { plugin: 'site', id: 'site.theme-page', path: '/theme', screen: 'site.theme' },
  // Content: the collections, one collection's entries, and one entry.
  { plugin: 'site', id: 'site.content-page', path: '/content', screen: 'site.content' },
  { plugin: 'site', id: 'site.collection-page', path: '/content/:collectionSlug', screen: 'site.content' },
  { plugin: 'site', id: 'site.entry-page', path: '/content/:collectionSlug/entries/:entryId', screen: 'site.content' },
  // Build for a client (AGL-3958), staff only: the one-screen build a workspace made with "Build for a client" lands on.
  { plugin: 'site', id: 'site.client-build-page', path: '/client-build', screen: 'site.clientBuild', scope: 'workspace' },
]

/** The core's half of the table; the plugins' and the spec screens' are added by `generate:native-contracts`. */
export const NATIVE_DEEP_LINKS: readonly NativeLinkRoute[] = SITE_PLATFORM_LINKS

/**
 * The table: the core's links, each plugin's `NATIVE_NAV_LINKS`, then the spec
 * screens' (`spec`). An id twice is refused by name, and so is a link whose
 * path and scope another link already answers with a different screen.
 */
export function assembleNativeDeepLinks(
  core: readonly NativeLinkRoute[],
  plugins: readonly NativeLinkRoute[] = [],
  specs: readonly NativeLinkRoute[] = [],
): NativeLinkRoute[] {
  const all = [...core, ...plugins, ...specs]
  const ids = new Set<string>()
  const answered = new Map<string, string>()
  for (const link of all) {
    if (ids.has(link.id)) throw new Error(`native links: ${link.id} is declared twice`)
    ids.add(link.id)
    const key = `${link.scope ?? '*'} ${link.path}`
    const screen = answered.get(key)
    if (screen && screen !== link.screen) {
      throw new Error(`native links: ${link.path} opens ${screen} and ${link.screen} in the same scope`)
    }
    answered.set(key, link.screen)
  }
  return all.map((link) => ({ ...link }))
}

// MARK: The matcher (`DeepLinks.swift`, `DeepLinks.kt`)

/** The console's own top-level sections, which are not workspaces and are matched whole. */
export const CONSOLE_TOP_LEVEL: readonly string[] = [
  'admin',
  'api',
  'auth',
  'billing',
  'manage',
  'signin',
  'signup',
  'support',
]

/** A console path split into the workspace and site it names, and the rest. */
export interface NativeLinkConsoleScope {
  orgSlug: string | null
  hostSlug: string | null
  rest: string
}

/** Splits `/{orgSlug}/hosts/{hostSlug}/…` and `/{orgSlug}/…` into the slugs and the rest. */
export function splitConsoleScope(path: string): NativeLinkConsoleScope {
  const segments = path.split('/').filter(Boolean)
  const first = segments[0]
  if (!first || CONSOLE_TOP_LEVEL.includes(first)) return { orgSlug: null, hostSlug: null, rest: path || '/' }
  if (segments.length >= 3 && segments[1] === 'hosts' && segments[2]) {
    return { orgSlug: first, hostSlug: segments[2], rest: `/${segments.slice(3).join('/')}` }
  }
  return { orgSlug: first, hostSlug: null, rest: `/${segments.slice(1).join('/')}` }
}

/** Whether a link's scope is the one a route is preferred in. */
export function nativeLinkScopeFits(scope: NativeLinkScope | undefined, link: NativeLinkConsoleScope): boolean {
  switch (scope) {
    case 'staff':
      return link.orgSlug === null
    case 'site':
      return link.hostSlug !== null
    case 'workspace':
      return link.orgSlug !== null && link.hostSlug === null
    default:
      return true
  }
}

interface PathParam {
  name: string
  values: Set<string> | null
  refuses: boolean
}

function pathParam(segment: string): PathParam | null {
  if (!segment.startsWith(':')) return null
  const body = segment.slice(1)
  const open = body.indexOf('(')
  if (open < 0 || !body.endsWith(')')) return { name: body, values: null, refuses: false }
  let list = body.slice(open + 1, -1)
  const refuses = list.startsWith('!')
  if (refuses) list = list.slice(1)
  return { name: body.slice(0, open), values: new Set(list.split('|').filter(Boolean)), refuses }
}

const admits = (param: PathParam, value: string) =>
  param.values === null ? true : param.refuses ? !param.values.has(value) : param.values.has(value)

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

/** Matches `/a/:b/c` against a path: the `:` params, or null. */
export function matchPathPattern(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split('/').filter(Boolean)
  const have = path.split('/').filter(Boolean)
  if (want.length !== have.length) return null
  const params: Record<string, string> = {}
  for (let index = 0; index < want.length; index += 1) {
    const param = pathParam(want[index])
    if (param) {
      const decoded = decode(have[index])
      if (decoded === null || !admits(param, decoded)) return null
      params[param.name] = decoded
    } else if (want[index] !== have[index]) {
      return null
    }
  }
  return params
}

interface RoutePattern {
  path: string
  query: Array<{ key: string; param: string }>
  openParams: number
  segments: number
}

function routePattern(pattern: string): RoutePattern {
  const at = pattern.indexOf('?')
  const path = at < 0 ? pattern : pattern.slice(0, at)
  const query =
    at < 0
      ? []
      : pattern
          .slice(at + 1)
          .split('&')
          .flatMap((pair) => {
            const eq = pair.indexOf('=')
            if (eq < 0) return []
            const value = pair.slice(eq + 1)
            return value.startsWith(':') ? [{ key: pair.slice(0, eq), param: value.slice(1) }] : []
          })
  const segments = path.split('/').filter(Boolean)
  const openParams = segments.filter((segment) => {
    const param = pathParam(segment)
    return param !== null && (param.values === null || param.refuses)
  }).length
  return { path, query, openParams, segments: segments.length }
}

/** `application/x-www-form-urlencoded` decoding, as `URLSearchParams` reads a query. */
export function queryParams(query: string): Record<string, string> {
  const params: Record<string, string> = {}
  for (const pair of query.split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const read = (raw: string) => decode(raw.replace(/\+/g, ' ')) ?? raw.replace(/\+/g, ' ')
    params[read(eq < 0 ? pair : pair.slice(0, eq))] = eq < 0 ? '' : read(pair.slice(eq + 1))
  }
  return params
}

/** A match: the route and its params. */
export interface NativeLinkMatch {
  route: NativeLinkRoute
  params: Record<string, string>
  /** Other routes the matcher ranked level with this one that open a different screen: a link two platforms could split on. */
  ties: NativeLinkRoute[]
}

/**
 * The route a scoped console path (the part after `/{orgSlug}/hosts/{hostSlug}`) and its query open: most segments
 * first, then the most query keys needed, then the fewest segments that take any value, then the table's order. When the
 * link's scope is known, a route preferred in that scope is taken over one that is not.
 */
export function matchNativeLink(
  rest: string,
  query: Record<string, string>,
  routes: readonly NativeLinkRoute[],
  scope?: NativeLinkConsoleScope,
): NativeLinkMatch | null {
  const ordered = routes
    .map((route, index) => ({ route, index, pattern: routePattern(route.path) }))
    .sort(
      (a, b) =>
        b.pattern.segments - a.pattern.segments ||
        b.pattern.query.length - a.pattern.query.length ||
        a.pattern.openParams - b.pattern.openParams ||
        a.index - b.index,
    )
  const passes = scope ? [true, false] : [false]
  for (const preferred of passes) {
    const hits = ordered.filter(({ route, pattern }) => {
      if (preferred && scope && !nativeLinkScopeFits(route.scope, scope)) return false
      return (
        matchPathPattern(pattern.path, rest) !== null &&
        pattern.query.every(({ key }) => (query[key] ?? '') !== '')
      )
    })
    const first = hits[0]
    if (!first) continue
    const params: Record<string, string> = { ...query }
    for (const { key, param } of first.pattern.query) params[param] = query[key]
    Object.assign(params, matchPathPattern(first.pattern.path, rest))
    const level = (entry: typeof first) =>
      entry.pattern.segments === first.pattern.segments &&
      entry.pattern.query.length === first.pattern.query.length &&
      entry.pattern.openParams === first.pattern.openParams
    const ties = hits.slice(1).filter((entry) => level(entry) && entry.route.screen !== first.route.screen)
    return { route: first.route, params, ties: ties.map((entry) => entry.route) }
  }
  return null
}

/** The Besigner's pages under `/{orgSlug}/hosts/{hostSlug}`: the console's `(editor)` route group, and nothing else. */
const BESIGNER_SITE_PATTERNS = [
  /^\/theme$/,
  /^\/templates\/[^/]+\/(besigner|preview)$/,
  /^\/emails\/[^/]+\/versions\/[^/]+\/besigner$/,
  /^\/screens\/[^/]+\/versions\/[^/]+(\/(besigner|preview|view))?$/,
  /^\/[^/]+\/[^/]+\/versions\/[^/]+\/(besigner|preview)$/,
]

/** The staff console's editor pages. */
const BESIGNER_STAFF_PATTERNS = [
  /^\/admin\/emails\/[^/]+\/versions\/[^/]+\/besigner$/,
  /^\/admin\/sites\/[^/]+\/preview\/[^/]+\/[^/]+$/,
]

/** Whether a whole console path (its query and fragment ignored) is a Besigner page: the only web content the apps show. */
export function isBesignerPath(path: string): boolean {
  const bare = path.split('#')[0].split('?')[0]
  if (!bare.startsWith('/') || bare.includes('//')) return false
  if (bare.split('/').some((segment) => segment === '..' || segment === '.')) return false
  if (BESIGNER_STAFF_PATTERNS.some((pattern) => pattern.test(bare))) return true
  const scope = splitConsoleScope(bare)
  if (!scope.hostSlug) return false
  return BESIGNER_SITE_PATTERNS.some((pattern) => pattern.test(scope.rest))
}

/** Where a console link goes in the apps (`NavPaths.link`): its last level. */
export type NativeLinkTarget =
  | { kind: 'screen'; screen: string; route: NativeLinkRoute; params: Record<string, string>; ties: NativeLinkRoute[] }
  | { kind: 'besigner' }
  | { kind: 'shell'; screen: 'shell.home' | 'shell.analytics' | 'shell.notifications' | 'shell.notificationSettings' }
  | { kind: 'unavailable'; over: string | null }

/**
 * A console link (a path with its query, no host) as the apps open it: a registered screen, the Besigner, one of the
 * shell's own pages, or "This page is not in the app" over the nearest page a route answers.
 */
export function resolveNativeLink(link: string, routes: readonly NativeLinkRoute[]): NativeLinkTarget {
  const full = link.split('#')[0]
  const at = full.indexOf('?')
  const path = at < 0 ? full : full.slice(0, at)
  const query = at < 0 ? {} : queryParams(full.slice(at + 1))
  const scope = splitConsoleScope(path)
  const found = matchNativeLink(scope.rest, query, routes, scope)
  if (found) {
    return { kind: 'screen', screen: found.route.screen, route: found.route, params: found.params, ties: found.ties }
  }
  if (isBesignerPath(full)) return { kind: 'besigner' }
  const rest = scope.rest
  if (rest.startsWith('/manage/notifications/settings')) return { kind: 'shell', screen: 'shell.notificationSettings' }
  if (rest.startsWith('/manage/notifications')) return { kind: 'shell', screen: 'shell.notifications' }
  if (rest === '/analytics' || rest.startsWith('/analytics/')) return { kind: 'shell', screen: 'shell.analytics' }
  if (rest === '/') return { kind: 'shell', screen: 'shell.home' }
  const segments = rest.split('/').filter(Boolean)
  for (let count = segments.length - 1; count >= 1; count -= 1) {
    const above = matchNativeLink(`/${segments.slice(0, count).join('/')}`, {}, routes, scope)
    if (above) return { kind: 'unavailable', over: above.route.screen }
  }
  return { kind: 'unavailable', over: null }
}
