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
 * Static plugin-bundle checks (AGL-426) — Strapi `strapi-plugin verify`
 * parity, but ALSO enforced server-side: the publish API runs the same
 * checks, so a bundle that fails locally fails there identically.
 *
 * The bundle is PARSED and the tree analysed (AGL-964). The checks used to
 * match source text with regexes, which meant they could not see computed
 * member access, could not follow a value into a call, and could not tell
 * code from a comment — `g['ev'+'al'](…)` passed while the words `eval(`
 * inside a comment failed. On a minified bundle, which every published
 * artifact is, that is close to no signal at all.
 *
 * These are still cheap heuristics, NOT a sandbox: they catch honest build
 * mistakes (leftover imports, missing entry exports, oversized bundles),
 * flag the APIs the platform never wants in marketplace code, and surface
 * the questions a reviewer should ask. A determined author can still hide
 * intent from any static pass. The real security boundary stays the trust
 * chain (sandbox iframe + per-manifest CSP / staff review + realm signing /
 * sha pinning / the kill switch).
 */

import { parse, type Node, type Options } from 'acorn'
// The leaf, not the barrel: the phishing screen's own reading of an input's
// type, autocomplete token and raw HTML (AGL-3362).
import {
  credentialForInputAttribute,
  credentialInHtml,
} from '@aglyn/shared-util-email/hosted-page-screen'
import { lookalikeBrandForHost } from '@aglyn/shared-util-email/outbound-phishing-screen'
import type { PluginContributions } from '../plugin-manager/plugin-contributions'
import {
  pluginConnectionEndpointHosts,
  pluginConnectionHostMatches,
  validatePluginConnections,
  type PluginConnectionDeclaration,
} from './plugin-connections'
import {
  PLUGIN_HOST_ABI_KEYS,
  PLUGIN_HOST_GLOBAL,
  PLUGIN_HOST_MODULE_KEYS,
} from './plugin-host-abi'
import { REALM_HOST_SURFACE_NAMES } from './realm-host-surface.generated'

/** The areas the verifier reports on, in the order a reviewer reads them. */
export type BundleCheckId =
  | 'parse'
  | 'entry'
  | 'self-contained'
  | 'host-abi'
  | 'size'
  | 'code-execution'
  | 'globals'
  | 'storage'
  | 'dynamic-import'
  | 'network'
  | 'obfuscation'
  | 'contributions'
  | 'credentials'
  | 'connections'

export interface BundleCheckProblem {
  level: 'error' | 'warning'
  message: string
  /**
   * Which check produced this. Optional so a verdict stored by an older
   * checker still reads — those findings render on their own rather than
   * under a check row.
   */
  check?: BundleCheckId
}

/**
 * `unknown` is the one that earns its keep (AGL-1087). A check that could
 * not run — the network diff with no manifest supplied, everything at all
 * when the parse failed — must not render as green, or the page tells a
 * reviewer something was verified when nothing looked at it.
 */
export type BundleCheckStatus = 'pass' | 'fail' | 'question' | 'unknown'

export interface BundleCheckSummary {
  id: BundleCheckId
  /** Reviewer-facing name of the area. */
  label: string
  status: BundleCheckStatus
  /** What the check actually saw, when that is worth stating on its own. */
  detail?: string
}

export interface BundleCheckResult {
  ok: boolean
  problems: BundleCheckProblem[]
  /** Every area, including the ones that found nothing (AGL-1087). */
  checks: BundleCheckSummary[]
  /** Which entry exports the source declares. */
  exports: { register: boolean; registerApi: boolean }
  /** What `register()` visibly registers (AGL-3116). */
  contributions: DetectedContributions
}

/**
 * What a bundle's `register()` visibly registers (AGL-3116): the declaration
 * its registration calls imply, read from the tree.
 */
export interface DetectedContributions {
  contributes: PluginContributions
  /**
   * Registrations the checker saw and could not read — an argument built at
   * runtime. What they contribute is unknown, so a declaration cannot be
   * checked against them and a reviewer has to read them.
   */
  unresolved: string[]
}

const CHECK_LABELS: Record<BundleCheckId, string> = {
  parse: 'Parses as an ES module',
  entry: 'Exports an entry point',
  'self-contained': 'Self-contained (no static imports)',
  'host-abi': 'Reads only what the host provides',
  size: 'Within the size limit',
  'code-execution': 'No eval / Function constructor',
  globals: 'No computed access on a global',
  storage: 'No direct storage or cookie access',
  'dynamic-import': 'No dynamic import of unknown code',
  network: 'Network calls match the manifest',
  obfuscation: 'No obfuscation shapes',
  contributions: 'Registrations match the declared contributions',
  credentials: 'No password, card or one-time-code inputs',
  connections: 'Declared connections are well formed and never called directly',
}

/** Check order as displayed — findings first would reorder on every bundle. */
const CHECK_ORDER: BundleCheckId[] = [
  'parse',
  'entry',
  'self-contained',
  'host-abi',
  'size',
  'code-execution',
  'globals',
  'storage',
  'dynamic-import',
  'network',
  'obfuscation',
  'contributions',
  'credentials',
  'connections',
]

export const MAX_PLUGIN_BUNDLE_BYTES = 1_000_000

/**
 * Stamped onto a cached verdict (AGL-962) so a stored result outlives only
 * the checker that produced it.
 *
 * `checkPluginBundle` is pure over immutable, content-addressed bytes, so a
 * verdict for a given sha256 never changes — but the CHECKS do. **Bump this
 * whenever a rule is added, removed or loosened**, and every stored verdict
 * from the old checker is ignored and recomputed on next read. Forgetting to
 * bump means a reviewer sees a verdict from a checker that no longer exists,
 * which is the failure mode re-running the verifier was meant to prevent.
 *
 * 2 — AST analysis replaces the regex scan (AGL-964).
 * 3 — per-check summary added to the verdict (AGL-1087).
 * 4 — calls through an alias are resolved (AGL-1090).
 * 5 — URLs held in a constant are resolved (AGL-1093).
 * 6 — registrations are compared with the declared contributions (AGL-3116).
 * 7 — inputs that collect a password, card or one-time code (AGL-3362).
 * 8 — declared network origins that are a brand's lookalike (AGL-3365).
 * 9 — lookups on the host ABI name only keys a host provides (AGL-3392).
 * 11 — declared connections are validated, and a bundle that calls one of
 *      their hosts itself is refused (AGL-4193).
 */
export const PLUGIN_VERIFIER_VERSION = 11

/** A verdict as stored on a `pluginVersions` doc (AGL-962). */
export interface StoredBundleVerdict {
  ok?: boolean
  problems?: BundleCheckProblem[]
  /** Present from verifier 3 on (AGL-1087). */
  checks?: BundleCheckSummary[]
  sha256?: string
  verifierVersion?: number
}

/**
 * Whether a stored verdict may be served instead of re-running the checks.
 *
 * Fails closed on every mismatch: no verdict, a verdict for different bytes
 * (a republished version keeps its version string but changes sha), or a
 * verdict from a checker that has since changed. Any of those means
 * download-and-recompute, which costs one page view rather than showing a
 * reviewer a verdict that was never true of the bundle in front of them.
 */
export function isStoredVerdictCurrent(
  stored: StoredBundleVerdict | null | undefined,
  sha256: string,
): boolean {
  if (!stored || !sha256) return false
  return (
    stored.sha256 === sha256 &&
    Number(stored.verifierVersion) === PLUGIN_VERIFIER_VERSION
  )
}

/**
 * Globals whose properties are the platform's business. Computed access on
 * one of these is flagged as computed access rather than by trying to
 * enumerate the property names an author might reach — `g[k]` hides its
 * property from any static pass, so the ACCESS is the finding.
 */
const GLOBAL_ROOTS = new Set([
  'globalThis',
  'window',
  'self',
  'top',
  'parent',
  'frames',
  'document',
])

/** Storage the platform never wants reached directly (use host-mediated data). */
const STORAGE_NAMES = new Set(['localStorage', 'sessionStorage', 'indexedDB'])

/** Network entry points, by the name they are called/constructed under. */
const NETWORK_CALLS = new Set(['fetch', 'sendBeacon'])
const NETWORK_CONSTRUCTORS = new Set([
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
])

/**
 * Names worth following through an alias (AGL-1090).
 *
 * `const f = fetch; f(url)` used to pass every check, and the network row
 * rendered a green "no network calls" rather than going quiet — a two-line
 * indirection defeating the signal this whole verifier exists to produce.
 * Aliasing a VALUE was the exact gap the project was created to close, and
 * resolving global objects (`const g = globalThis`) never covered it.
 *
 * Reassignment, `arr[0]`, an object property and passing the function as an
 * argument all stay out of reach. The bar is that the cheap form is not free.
 */
const ALIASABLE_CALLABLES = new Set([
  'eval',
  'Function',
  'fetch',
  'sendBeacon',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
])

/**
 * Callees that legitimately take an absolute URL and reach nothing — so a URL
 * literal passed to them is not a call the network check failed to follow.
 * `createElementNS` matters most: an SVG namespace argument appears in a large
 * share of real bundles.
 */
const URL_TAKING_NON_CALLS = new Set([
  'URL',
  'URLSearchParams',
  'createElementNS',
  'createDocument',
])

/** Beyond this, a single line is not source a reviewer can read. */
const MAX_READABLE_LINE = 100_000
/** A base64 blob at least this long is worth decoding before approving. */
const MIN_SUSPICIOUS_BASE64 = 1024
/** How many `_0x…` names before the bundle counts as machine-obfuscated. */
const MIN_OBFUSCATED_NAMES = 5
/** Verdicts are stored on a version doc; keep them bounded. */
const MAX_PROBLEMS = 40

const OBFUSCATED_NAME = /^_0x[0-9a-f]{4,}$/i
const BASE64_BLOB = /^[A-Za-z0-9+/\r\n]+={0,2}$/

type AnyNode = Node & Record<string, unknown>

/**
 * Child keys that are NOT expressions in the surrounding scope — a
 * non-computed `.property`, an object literal key, a label. Walking into
 * them would read `x.localStorage` on an unrelated object as a global
 * storage access.
 */
const skippedChild = (node: AnyNode, key: string): boolean => {
  switch (node.type) {
    case 'MemberExpression':
      return key === 'property' && !node['computed']
    case 'Property':
    case 'PropertyDefinition':
    case 'MethodDefinition':
      return key === 'key' && !node['computed']
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return key === 'label'
    case 'ImportSpecifier':
    case 'ExportSpecifier':
      return true
    default:
      return false
  }
}

/** Depth-first walk over every expression-position node in the tree. */
function walk(root: AnyNode, visit: (node: AnyNode) => void): void {
  const stack: AnyNode[] = [root]
  while (stack.length) {
    const node = stack.pop()
    if (!node) continue
    visit(node)
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue
      if (skippedChild(node, key)) continue
      const value = node[key]
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === 'object' && typeof item.type === 'string')
            stack.push(item as AnyNode)
        }
      } else if (
        value &&
        typeof value === 'object' &&
        typeof (value as AnyNode).type === 'string'
      ) {
        stack.push(value as AnyNode)
      }
    }
  }
}

/**
 * The string a node evaluates to, when that is knowable without running it.
 * Covers the shapes used to hide a property name from a text scan: a
 * string literal, a template with no interpolation, and literals added
 * together (`'ev' + 'al'`).
 */
function staticString(
  node: AnyNode | null | undefined,
  constants?: ReadonlyMap<string, string>,
): string | null {
  if (!node) return null
  if (node.type === 'Literal')
    return typeof node['value'] === 'string' ? (node['value'] as string) : null
  // A name bound once to a constant string (AGL-1093). `const ENDPOINT =
  // 'https://…'; fetch(ENDPOINT)` is the idiomatic way to write a request,
  // and refusing to read it meant the network diff quietly did not run for
  // the bundles most likely to be honest.
  if (node.type === 'Identifier' && constants)
    return constants.get(node['name'] as string) ?? null
  if (node.type === 'TemplateLiteral') {
    const expressions = (node['expressions'] ?? []) as AnyNode[]
    const quasis = (node['quasis'] ?? []) as Array<{
      value: { cooked?: string }
    }>
    if (!expressions.length) {
      return quasis.length === 1 ? quasis[0]?.value?.cooked ?? null : null
    }
    // `${BASE}/zen` — resolvable exactly when every hole is.
    let out = ''
    for (let index = 0; index < quasis.length; index += 1) {
      out += quasis[index]?.value?.cooked ?? ''
      if (index < expressions.length) {
        const filled = staticString(expressions[index], constants)
        if (filled === null) return null
        out += filled
      }
    }
    return out
  }
  if (node.type === 'BinaryExpression' && node['operator'] === '+') {
    const left = staticString(node['left'] as AnyNode, constants)
    const right = staticString(node['right'] as AnyNode, constants)
    return left !== null && right !== null ? left + right : null
  }
  return null
}

/** The property name a member expression reads, computed or not. */
function propertyName(
  node: AnyNode,
  constants?: ReadonlyMap<string, string>,
): string | null {
  const property = node['property'] as AnyNode
  if (!node['computed'])
    return property?.type === 'Identifier'
      ? (property['name'] as string)
      : null
  return staticString(property, constants)
}

/**
 * The origin of a URL argument, when it is a knowable http(s) URL.
 *
 * Scheme-checked HERE, once (AGL-1094). An opaque origin — every `data:`,
 * `blob:` and `javascript:` URL — makes `new URL(x).origin` the STRING
 * `"null"`, and a caller that then re-parsed that string threw `Invalid URL`
 * and took the whole checker down with it. Nothing downstream should have to
 * know that, so nothing downstream gets the chance.
 */
function literalOrigin(
  node: AnyNode | undefined,
  constants?: ReadonlyMap<string, string>,
): string | null {
  const value = staticString(node, constants)
  if (!value) return null
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) ? url.origin : null
  } catch {
    return null
  }
}

interface CheckOptions {
  maxBytes?: number
  /**
   * The origins the manifest declares under `capabilities.network`. A
   * network call the manifest does not account for is the single most
   * useful signal the tree makes available — and the per-manifest CSP
   * would block it at runtime anyway, so the bundle and its manifest
   * disagreeing is a bug the publisher wants to hear about at publish
   * time, not a mystery in production. Undefined = "not supplied", which
   * downgrades those findings to warnings, because a checker that was
   * never told what was declared cannot claim anything was undeclared.
   */
  declaredNetwork?: string[]
  /**
   * The manifest's `contributes` block (AGL-3116): `null` when the manifest
   * declares none, `undefined` when no manifest was supplied — which leaves
   * the comparison `unknown`, as the network diff is without its manifest.
   */
  declaredContributions?: PluginContributions | null
  /**
   * Refuse a bundle that registers something while its manifest declares no
   * contributions at all. Set where a NEW version is judged — the publish
   * pipeline and the local verifier that mirrors it. The review page and the
   * re-verification sweep judge versions published before the contract,
   * which load under its default, and a rule they were never held to must
   * not turn them red after the fact.
   */
  requireContributions?: boolean
  /**
   * The manifest's `connections` block, as the publisher wrote it (AGL-4193):
   * `null` (or an empty list) when it declares none, `undefined` when no
   * manifest was supplied, which leaves the row `unknown`. Validated here with
   * the same function `validatePluginManifest` uses, so the local CLI refuses
   * what the publish API refuses, and compared with the bundle's network
   * calls: a connection's hosts are the PLATFORM's to call with the site's
   * token, so a bundle that calls one itself is refused.
   */
  declaredConnections?: unknown
}

/** The detection result of a bundle no pass could read. */
const NOTHING_DETECTED: DetectedContributions = { contributes: {}, unresolved: [] }

/**
 * Registration calls whose argument says what a bundle contributes, by the
 * name they are reached through: `h.aglyn.registerConsoleExtension(...)`,
 * `registerConsoleExtension(...)` after the realm template's host mapping,
 * `aglyn.components.registerComponent(...)`.
 */
const REGISTRATION_CALLS = new Set([
  'registerConsoleExtension',
  'registerSiteRuntime',
  'registerComponent',
  'addDependency',
  'defineUiFeatureBundle',
])

/**
 * Console extension fields the shell draws on every screen of a workspace:
 * nav tabs, organization tabs, providers, staff pages and the dashboard and
 * settings entries. A plugin registering any of them loads with the shell.
 */
const SHELL_EXTENSION_FIELDS = [
  'navItems',
  'orgNavItems',
  'providers',
  'staffPages',
  'dashboardCards',
  'settingsSections',
]

/**
 * What `register()` visibly registers (AGL-3116), read from the tree.
 *
 * A heuristic like every check here: it reads registration calls whose
 * arguments are written out — an object literal, a string or a named slot —
 * and reports every call it cannot read as `unresolved` rather than guessing.
 * The declaration stays the contract; this is how a publisher learns theirs
 * is incomplete before a published page fails to load the plugin.
 */
function detectRegistrations(
  program: AnyNode,
  constants: ReadonlyMap<string, string>,
): DetectedContributions {
  const slots = new Set<string>()
  const routes = new Set<string>()
  const orgRoutes = new Set<string>()
  const components = new Set<string>()
  const features = new Set<string>()
  const unresolved = new Set<string>()
  let shell = false

  const objectProperty = (
    object: AnyNode | undefined,
    name: string,
  ): AnyNode | undefined => {
    if (object?.type !== 'ObjectExpression') return undefined
    for (const property of (object['properties'] ?? []) as AnyNode[]) {
      if (property.type !== 'Property') continue
      const key = property['key'] as AnyNode
      const keyName =
        !property['computed'] && key?.type === 'Identifier'
          ? (key['name'] as string)
          : staticString(key, constants)
      if (keyName === name) return property['value'] as AnyNode
    }
    return undefined
  }
  const listOf = (node: AnyNode | undefined): AnyNode[] | null =>
    node?.type === 'ArrayExpression' ? ((node['elements'] ?? []) as AnyNode[]) : null
  // A slot as a widget names it: a string, or a catalog entry
  // (`CONSOLE_WIDGET_SLOTS.hostActivity`), whose property IS the slot id.
  const slotName = (node: AnyNode | undefined): string | null => {
    const literal = staticString(node, constants)
    if (literal !== null) return literal
    return node?.type === 'MemberExpression' ? propertyName(node, constants) : null
  }

  walk(program, (node) => {
    if (node.type !== 'CallExpression') return
    const callee = node['callee'] as AnyNode
    const name =
      callee?.type === 'Identifier'
        ? (callee['name'] as string)
        : callee?.type === 'MemberExpression'
          ? propertyName(callee, constants)
          : null
    if (!name || !REGISTRATION_CALLS.has(name)) return
    const args = (node['arguments'] ?? []) as AnyNode[]
    if (name === 'registerConsoleExtension') {
      const extension = args[0]
      if (extension?.type !== 'ObjectExpression') {
        unresolved.add('a console extension built at runtime')
        return
      }
      const widgets = objectProperty(extension, 'widgets')
      if (widgets) {
        const list = listOf(widgets)
        if (!list) unresolved.add('a console widget list built at runtime')
        for (const widget of list ?? []) {
          const slot = slotName(objectProperty(widget, 'slot'))
          if (slot) slots.add(slot)
          else unresolved.add('a console widget whose slot is built at runtime')
        }
      }
      for (const field of SHELL_EXTENSION_FIELDS) {
        const value = objectProperty(extension, field)
        if (!value) continue
        shell = true
        if (field !== 'navItems' && field !== 'orgNavItems') continue
        const into = field === 'navItems' ? routes : orgRoutes
        const list = listOf(value)
        if (!list) unresolved.add(`console ${field} built at runtime`)
        for (const item of list ?? []) {
          const href = staticString(objectProperty(item, 'href'), constants)
          if (href) into.add(href)
          else unresolved.add(`a console ${field} entry whose href is built at runtime`)
        }
      }
      return
    }
    if (name === 'registerSiteRuntime') {
      const id = staticString(objectProperty(args[0], 'runtimeId'), constants)
      if (id) features.add(id)
      else unresolved.add('a site runtime whose runtimeId is built at runtime')
      return
    }
    if (name === 'registerComponent') {
      const id = staticString(objectProperty(args[1], '$id'), constants)
      if (id) components.add(id)
      else unresolved.add('a canvas component whose $id is built at runtime')
      return
    }
    // `addDependency` / `defineUiFeatureBundle`: a component bundle whose
    // entries register later, from a list this pass does not follow.
    unresolved.add('a canvas component bundle')
  })

  const contributes: PluginContributions = {}
  if (components.size || features.size) {
    contributes.site = {
      ...(components.size ? { components: [...components].sort() } : {}),
      ...(features.size ? { features: [...features].sort() } : {}),
    }
  }
  if (slots.size || routes.size || orgRoutes.size || shell) {
    contributes.console = {
      ...(slots.size ? { slots: [...slots].sort() } : {}),
      ...(routes.size ? { routes: [...routes].sort() } : {}),
      ...(orgRoutes.size ? { orgRoutes: [...orgRoutes].sort() } : {}),
      ...(shell ? { shell: true } : {}),
    }
  }
  return { contributes, unresolved: [...unresolved].sort() }
}

/** A declaration in the words a reviewer reads: `console slots hostActivity`. */
function describeContributions(contributes: PluginContributions): string {
  const parts: string[] = []
  const site = contributes.site ?? {}
  const shell = contributes.console ?? {}
  if (site.components?.length) parts.push(`site components ${site.components.join(', ')}`)
  if (site.features?.length) parts.push(`site features ${site.features.join(', ')}`)
  if (shell.slots?.length) parts.push(`console slots ${shell.slots.join(', ')}`)
  if (shell.routes?.length) parts.push(`console routes ${shell.routes.join(', ')}`)
  if (shell.orgRoutes?.length) {
    parts.push(`console organization routes ${shell.orgRoutes.join(', ')}`)
  }
  if (shell.shell) parts.push('the console shell')
  return parts.join(' · ') || 'nothing'
}

/**
 * The `contributions` area (AGL-3116): what the bundle registers against what
 * its manifest declares.
 *
 * Every registration the tree shows must be declared, because the loaders
 * read ONLY the declaration: a slot the manifest omits is a slot whose
 * screens never load the plugin, and a component it omits is an element that
 * renders empty on every published page that places it. A declared entry the
 * bundle never registers is a warning — the plugin loads there for nothing.
 */
function compareContributions(
  detected: DetectedContributions,
  options: CheckOptions | undefined,
  add: (
    level: BundleCheckProblem['level'],
    check: BundleCheckId,
    message: string,
  ) => void,
  details: Map<BundleCheckId, string>,
  markUnknown: (check: BundleCheckId) => void,
): void {
  const found = detected.contributes
  const registers = describeContributions(found)
  const registersSomething =
    Boolean(found.site || found.console) || detected.unresolved.length > 0
  const unreadable = detected.unresolved.length
    ? ` It also makes registrations the checker could not read: ${detected.unresolved.join('; ')}.`
    : ''
  const declared = options?.declaredContributions
  if (declared === undefined) {
    // Nothing to compare against is `unknown`, never a pass — the same
    // reading the network row gives a bundle checked without its manifest.
    if (!registersSomething) {
      details.set('contributions', 'registers nothing')
      return
    }
    markUnknown('contributions')
    details.set(
      'contributions',
      `registers ${registers} — no manifest was supplied, so nothing was compared`,
    )
    return
  }
  if (declared === null) {
    details.set(
      'contributions',
      registersSomething ? `undeclared · registers ${registers}` : 'declares and registers nothing',
    )
    if (!registersSomething) return
    add(
      options?.requireContributions ? 'error' : 'warning',
      'contributions',
      `the manifest declares no "contributes", and register() registers ` +
        `${registers}.${unreadable} Declare it — ` +
        `"contributes": ${JSON.stringify(found)} — because the loaders place ` +
        'a plugin by its declaration alone. Undeclared, a published page ' +
        'loads it only where its element is placed and the console loads it ' +
        'with the shell.',
    )
    return
  }

  details.set('contributions', `declares ${describeContributions(declared)}`)
  const missing = (
    label: string,
    registered: readonly string[] | undefined,
    listed: readonly string[] | undefined,
    consequence: string,
  ) => {
    for (const id of registered ?? []) {
      if ((listed ?? []).includes(id)) continue
      add(
        'error',
        'contributions',
        `register() registers ${label} "${id}", which the manifest does not ` +
          `declare — ${consequence}`,
      )
    }
  }
  missing(
    'the site component',
    found.site?.components,
    declared.site?.components,
    'a published page that places it would never load the plugin',
  )
  missing(
    'the site feature',
    found.site?.features,
    declared.site?.features,
    'no published page would ever load the plugin to run it',
  )
  missing(
    'a widget in the console slot',
    found.console?.slots,
    declared.console?.slots,
    'a console page that renders the slot would never load the plugin',
  )
  missing(
    'the console route',
    found.console?.routes,
    declared.console?.routes,
    'the route would not find the plugin that serves it',
  )
  missing(
    'the console organization route',
    found.console?.orgRoutes,
    declared.console?.orgRoutes,
    'the route would not find the plugin that serves it',
  )
  if (found.console?.shell && !declared.console?.shell) {
    add(
      'error',
      'contributions',
      'register() adds a nav tab, a provider or another entry the console ' +
        'shell draws on every page, and the manifest does not declare ' +
        '"console": { "shell": true } — the shell would draw it only on ' +
        'pages that happened to load the plugin for something else',
    )
  }
  if (detected.unresolved.length) {
    add(
      'warning',
      'contributions',
      `the checker could not read ${detected.unresolved.join('; ')} — ` +
        'confirm the declaration covers what it registers',
    )
  }
  const unused = (
    label: string,
    listed: readonly string[] | undefined,
    registered: readonly string[] | undefined,
  ) => {
    // Only when every registration of that kind was readable: an unreadable
    // one may be exactly the entry that is declared.
    if (detected.unresolved.length) return
    for (const id of listed ?? []) {
      if ((registered ?? []).includes(id)) continue
      add(
        'warning',
        'contributions',
        `the manifest declares ${label} "${id}", and register() never ` +
          'registers it — the plugin would load there for nothing',
      )
    }
  }
  unused('the site component', declared.site?.components, found.site?.components)
  unused('the site feature', declared.site?.features, found.site?.features)
  unused('the console slot', declared.console?.slots, found.console?.slots)
}

/**
 * Inputs a bundle builds that collect a password, a card number or a
 * one-time code (AGL-3362) — a reviewer's QUESTION, never a failure.
 *
 * The phishing screen holds a published page whose author defined such a
 * field, but a plugin renders its own inputs from code the page screen never
 * reads. So the same reading is applied here, to the bundle, at review: an
 * input's `type` or `autocomplete` in an object literal (`createElement`
 * props, a JSX runtime call, a DOM `Object.assign`), in `setAttribute`, and
 * in any HTML string. A warning rather than an error because a legitimate
 * plugin can own a sign-in (a members-only area, a booking account); what the
 * reviewer asks is whether its credentials go anywhere but its declared
 * origins. The sandbox tier cannot post a native form at all — its frame
 * has no `allow-forms` and its CSP says `form-action 'none'` — so the
 * question is about `connect-src`, which the network check already lists.
 */
function credentialInputsIn(
  program: AnyNode,
  constants: ReadonlyMap<string, string>,
): string[] {
  const found = new Set<'password' | 'card' | 'otp'>()
  const keyOf = (node: AnyNode): string | null => {
    const key = node['key'] as AnyNode
    if (!key) return null
    if (!node['computed'] && key.type === 'Identifier') return key['name'] as string
    return staticString(key, constants)
  }
  walk(program, (node) => {
    if (node.type === 'Property') {
      const key = keyOf(node)
      const value = staticString(node['value'] as AnyNode, constants)
      const field = key && value !== null ? credentialForInputAttribute(key, value) : null
      if (field) found.add(field)
    } else if (node.type === 'CallExpression') {
      const callee = node['callee'] as AnyNode
      const args = (node['arguments'] ?? []) as AnyNode[]
      if (callee?.type === 'MemberExpression' && propertyName(callee, constants) === 'setAttribute') {
        const name = staticString(args[0], constants)
        const value = staticString(args[1], constants)
        const field = name !== null && value !== null ? credentialForInputAttribute(name, value) : null
        if (field) found.add(field)
      }
    } else if (node.type === 'Literal' && typeof node['value'] === 'string') {
      const field = credentialInHtml(node['value'] as string)
      if (field) found.add(field)
    } else if (node.type === 'TemplateLiteral') {
      const text = ((node['quasis'] ?? []) as AnyNode[])
        .map((quasi) => String((quasi['value'] as { cooked?: string } | undefined)?.cooked ?? ''))
        .join('')
      const field = credentialInHtml(text)
      if (field) found.add(field)
    }
  })
  const words = { password: 'a password', card: 'a card number or security code', otp: 'a one-time code' }
  return [...found].map(
    (field) =>
      `builds an input that collects ${words[field]} — confirm what it is for, and that ` +
      'it is sent only to the origins the manifest declares',
  )
}

/**
 * Declared network origins that wear a brand without being the brand's
 * (AGL-3365) — a reviewer's QUESTION, read with the phishing screen's own
 * lookalike rule (`lookalikeBrandForHost`), the one that holds a link in an
 * email or on a page.
 *
 * The manifest's origins are what the loader stamps into the plugin frame's
 * `connect-src`, so they are exactly where a plugin's data and a visitor's
 * input can go. A plugin that integrates with PayPal declares
 * `https://api-m.paypal.com`, which is PayPal's own domain and passes; one that
 * declares `https://paypal-verify.net` or `https://aglyn-billing.com` is
 * sending somewhere dressed as somebody else. A warning rather than an error
 * because every plugin version is reviewed before it installs, and the
 * reviewer is the one who can ask whose domain it is.
 */
function lookalikeDeclaredOrigins(declared: readonly string[]): string[] {
  const messages: string[] = []
  for (const origin of declared) {
    let host: string
    try {
      host = new URL(origin).hostname
    } catch {
      continue
    }
    const brand = lookalikeBrandForHost(host)
    if (brand) {
      messages.push(
        `the manifest declares ${origin}, which wears the ${brand.label} name ` +
          `but is not ${brand.label}'s domain — confirm whose it is before approving`,
      )
    }
  }
  return messages
}

/**
 * Walks every expression-position node with its parent, by the same rules as
 * {@link walk}.
 */
function walkWithParents(
  root: AnyNode,
  visit: (node: AnyNode, parent: AnyNode | null) => void,
): void {
  const stack: Array<[AnyNode, AnyNode | null]> = [[root, null]]
  while (stack.length) {
    const entry = stack.pop()
    if (!entry) continue
    const [node, parent] = entry
    visit(node, parent)
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue
      if (skippedChild(node, key)) continue
      const value = node[key]
      const children = Array.isArray(value) ? value : [value]
      for (const child of children) {
        if (
          child &&
          typeof child === 'object' &&
          typeof (child as AnyNode).type === 'string'
        ) {
          stack.push([child as AnyNode, node])
        }
      }
    }
  }
}

const FUNCTION_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

/** Nodes that open a scope a name can be declared in. */
const SCOPE_TYPES = new Set([
  'Program',
  ...FUNCTION_TYPES,
  'BlockStatement',
  'StaticBlock',
  'SwitchStatement',
  'CatchClause',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'ClassExpression',
])

/** The names a binding pattern declares: `a`, `{ a, b: c }`, `[a, ...b]`, `a = 1`. */
function patternNames(pattern: AnyNode | null | undefined, into: Set<string>): void {
  if (!pattern) return
  switch (pattern.type) {
    case 'Identifier':
      into.add(pattern['name'] as string)
      return
    case 'AssignmentPattern':
      return patternNames(pattern['left'] as AnyNode, into)
    case 'RestElement':
      return patternNames(pattern['argument'] as AnyNode, into)
    case 'ArrayPattern':
      for (const element of (pattern['elements'] ?? []) as AnyNode[]) patternNames(element, into)
      return
    case 'ObjectPattern':
      for (const property of (pattern['properties'] ?? []) as AnyNode[]) {
        patternNames(
          (property.type === 'RestElement' ? property : property['value']) as AnyNode,
          into,
        )
      }
      return
  }
}

/** The declarations a statement list makes itself: `let`/`const`/`class`/`function`. */
function lexicalNames(statements: readonly AnyNode[], into: Set<string>): void {
  for (const statement of statements) {
    if (statement?.type === 'VariableDeclaration' && statement['kind'] !== 'var') {
      for (const declarator of (statement['declarations'] ?? []) as AnyNode[]) {
        patternNames(declarator['id'] as AnyNode, into)
      }
    }
    if (
      (statement?.type === 'FunctionDeclaration' || statement?.type === 'ClassDeclaration') &&
      statement['id']
    ) {
      into.add((statement['id'] as AnyNode)['name'] as string)
    }
  }
}

/** Every `var` a function body declares, however deep, short of a nested function. */
function varNames(node: AnyNode | null | undefined, into: Set<string>): void {
  if (!node || typeof node !== 'object') return
  if (FUNCTION_TYPES.has(node.type)) return
  if (node.type === 'VariableDeclaration' && node['kind'] === 'var') {
    for (const declarator of (node['declarations'] ?? []) as AnyNode[]) {
      patternNames(declarator['id'] as AnyNode, into)
    }
  }
  for (const [field, value] of Object.entries(node)) {
    if (field === 'type' || !value || typeof value !== 'object') continue
    if (Array.isArray(value)) for (const child of value) varNames(child as AnyNode, into)
    else if ('type' in (value as object)) varNames(value as AnyNode, into)
  }
}

/** The names a scope node declares for its own body. */
function declaredNames(scope: AnyNode): Set<string> {
  const names = new Set<string>()
  if (FUNCTION_TYPES.has(scope.type)) {
    for (const param of (scope['params'] ?? []) as AnyNode[]) patternNames(param, names)
    if (scope.type === 'FunctionExpression' && scope['id']) {
      names.add((scope['id'] as AnyNode)['name'] as string)
    }
    const body = scope['body'] as AnyNode
    if (body?.type === 'BlockStatement') {
      for (const statement of (body['body'] ?? []) as AnyNode[]) varNames(statement, names)
      lexicalNames((body['body'] ?? []) as AnyNode[], names)
    }
    return names
  }
  switch (scope.type) {
    case 'Program':
    case 'BlockStatement':
    case 'StaticBlock':
      lexicalNames((scope['body'] ?? []) as AnyNode[], names)
      break
    case 'SwitchStatement':
      for (const branch of (scope['cases'] ?? []) as AnyNode[]) {
        lexicalNames((branch['consequent'] ?? []) as AnyNode[], names)
      }
      break
    case 'CatchClause':
      patternNames(scope['param'] as AnyNode, names)
      break
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement': {
      const head = (scope['init'] ?? scope['left']) as AnyNode | null
      if (head?.type === 'VariableDeclaration' && head['kind'] !== 'var') lexicalNames([head], names)
      break
    }
    case 'ClassExpression':
      if (scope['id']) names.add((scope['id'] as AnyNode)['name'] as string)
      break
  }
  return names
}

/**
 * Whether an identifier refers to a variable, rather than naming a property,
 * a key or a label.
 */
function isReference(node: AnyNode, parent: AnyNode | null | undefined): boolean {
  if (!parent) return true
  switch (parent.type) {
    case 'MemberExpression':
      return parent['object'] === node || parent['computed'] === true
    case 'Property':
      if (parent['key'] === node && parent['computed'] !== true) {
        return parent['shorthand'] === true && parent['value'] === node
      }
      return true
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return parent['key'] !== node || parent['computed'] === true
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return false
    case 'ExportSpecifier':
      return parent['local'] === node
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      return false
    default:
      return true
  }
}

/**
 * What a bundle reads from the host ABI (AGL-3392), read off the bytes.
 *
 * The realm Rollup configs compile each host import into
 * `const host = globalThis.__AGLYN_PLUGIN_HOST__; … host["mui"]`, and each use
 * of an import into a member read on that: `_aglynHost_mui.Button`. So:
 *
 * - `read` / `unknown` / `computed` are the KEYS a bundle reads off the host
 *   object. A key outside `PLUGIN_HOST_ABI_KEYS` is undefined on every host
 *   and the bundle fails where it is used; a key chosen at runtime cannot be
 *   reviewed at all.
 * - `imports` is what it reads from each host MODULE, by name, so each name
 *   can be checked against what the host holds. A module handed around as a
 *   value (`import * as M`, a spread, a computed read) cannot be narrowed and
 *   records `'*'`.
 *
 * The host is reached through `globalThis.__AGLYN_PLUGIN_HOST__`, a name bound
 * to it, or the parameter of the exported `register(host)` — the last only
 * inside `register` itself, since the same name elsewhere is another variable.
 * A bad key on that parameter is a warning rather than a refusal: bundles
 * written before this check read it freely, and refusing them would report a
 * regression on bytes that are already installed.
 */
function hostAbiReads(
  program: AnyNode,
  constants: ReadonlyMap<string, string>,
  isGlobalRef: (node: AnyNode | null | undefined) => boolean,
): {
  read: Set<string>
  unknown: Set<string>
  /** Read off `register`'s parameter, which could be a bundle's own mistake. */
  unknownOnParam: Set<string>
  computed: number
  computedOnParam: number
  imports: Partial<Record<string, readonly string[] | '*'>>
} {
  const parents = new Map<AnyNode, AnyNode | null>()
  const identifiers = new Map<string, AnyNode[]>()
  walkWithParents(program, (node, parent) => {
    parents.set(node, parent)
    if (node.type === 'Identifier') {
      const name = node['name'] as string
      const list = identifiers.get(name)
      if (list) list.push(node)
      else identifiers.set(name, [node])
    }
  })
  // Scope (AGL-3394). A minifier names the host alias `e`, and names every
  // other function's first parameter `e` too, so a name only resolves to the
  // host where no nearer scope declares it again.
  const scopeNames = new Map<AnyNode, Set<string>>()
  const namesOf = (scope: AnyNode): Set<string> => {
    let found = scopeNames.get(scope)
    if (!found) {
      found = declaredNames(scope)
      scopeNames.set(scope, found)
    }
    return found
  }
  /** The scope a declarator's name belongs to: its function for `var`, else its block. */
  const bindingScope = (declarator: AnyNode): AnyNode | null => {
    const declaration = parents.get(declarator)
    const functionScoped = declaration?.['kind'] === 'var'
    for (let at = parents.get(declaration as AnyNode); at; at = parents.get(at)) {
      if (functionScoped ? FUNCTION_TYPES.has(at.type) || at.type === 'Program' : SCOPE_TYPES.has(at.type)) {
        return at
      }
    }
    return null
  }
  /** Whether `ref` means the binding `name` declared in `scope`. */
  const resolvesTo = (ref: AnyNode, name: string, scope: AnyNode | null): boolean => {
    if (!isReference(ref, parents.get(ref))) return false
    for (let at = parents.get(ref); at; at = parents.get(at)) {
      if (at === scope) return true
      if (SCOPE_TYPES.has(at.type) && namesOf(at).has(name)) return false
    }
    return scope === null
  }

  const isHostGlobal = (node: AnyNode | null | undefined): boolean =>
    (node?.type === 'Identifier' && node['name'] === PLUGIN_HOST_GLOBAL) ||
    (node?.type === 'MemberExpression' &&
      isGlobalRef(node['object'] as AnyNode) &&
      propertyName(node) === PLUGIN_HOST_GLOBAL)

  // Names bound to the host object, each with the scope it is declared in:
  // a declarator's block or function, or the `register(host)` function for its
  // parameter.
  const hostNames = new Map<string, { scope: AnyNode | null; param: boolean }>()
  walk(program, (node) => {
    if (node.type === 'VariableDeclarator') {
      const id = node['id'] as AnyNode
      const init = node['init'] as AnyNode | null
      const roots =
        init?.type === 'LogicalExpression'
          ? [init['left'] as AnyNode, init['right'] as AnyNode]
          : [init]
      if (id?.type === 'Identifier' && roots.some(isHostGlobal)) {
        hostNames.set(id['name'] as string, { scope: bindingScope(node), param: false })
      }
    }
    if (
      node.type === 'FunctionDeclaration' &&
      (node['id'] as AnyNode | null)?.['name'] === 'register'
    ) {
      const param = ((node['params'] ?? []) as AnyNode[])[0]
      if (param?.type === 'Identifier' && !hostNames.has(param['name'] as string)) {
        hostNames.set(param['name'] as string, { scope: node, param: true })
      }
    }
  })
  /** `'global'` for the host reached by name, `'param'` for `register(host)`. */
  const hostRef = (
    node: AnyNode | null | undefined,
  ): 'global' | 'param' | null => {
    if (isHostGlobal(node)) return 'global'
    if (node?.type !== 'Identifier') return null
    const name = node['name'] as string
    const binding = hostNames.get(name)
    if (!binding || !resolvesTo(node, name, binding.scope)) return null
    return binding.param ? 'param' : 'global'
  }

  const modules = new Set<string>(PLUGIN_HOST_MODULE_KEYS)
  const allowed = new Set<string>(PLUGIN_HOST_ABI_KEYS)
  const read = new Set<string>()
  const unknown = new Set<string>()
  const unknownOnParam = new Set<string>()
  let computed = 0
  let computedOnParam = 0
  const names = new Map<string, Set<string> | '*'>()
  const whole = (key: string): void => {
    names.set(key, '*')
  }
  const note = (key: string, name: string | null): void => {
    if (name === null) return whole(key)
    const current = names.get(key)
    if (current === '*') return
    if (current) current.add(name)
    else names.set(key, new Set([name]))
  }
  const seenAliases = new Set<AnyNode>()

  /** Records how one reference to a lazy key's module is used. */
  const useOf = (key: string, ref: AnyNode): void => {
    const parent = parents.get(ref)
    // A presence check reads no name from the module: `if (!h.aglyn) return`
    // is how a bundle stays inert on a host without the key, and every
    // example plugin does it.
    if (
      (parent?.type === 'UnaryExpression' &&
        (parent['operator'] === '!' || parent['operator'] === 'typeof')) ||
      ((parent?.type === 'IfStatement' || parent?.type === 'ConditionalExpression') &&
        parent['test'] === ref)
    ) {
      return
    }
    if (parent?.type === 'MemberExpression' && parent['object'] === ref) {
      return note(key, propertyName(parent, constants))
    }
    if (parent?.type === 'VariableDeclarator' && parent['init'] === ref) {
      const id = parent['id'] as AnyNode
      if (id?.type === 'Identifier') {
        const alias = id['name'] as string
        if (seenAliases.has(parent)) return
        seenAliases.add(parent)
        const scope = bindingScope(parent)
        for (const use of identifiers.get(alias) ?? []) {
          if (use !== id && resolvesTo(use, alias, scope)) useOf(key, use)
        }
        return
      }
      if (id?.type === 'ObjectPattern') {
        for (const property of (id['properties'] ?? []) as AnyNode[]) {
          if (property.type !== 'Property' || property['computed']) {
            return whole(key)
          }
          const propertyKey = property['key'] as AnyNode
          const name =
            propertyKey?.type === 'Identifier'
              ? (propertyKey['name'] as string)
              : staticString(propertyKey)
          note(key, name)
        }
        return
      }
    }
    whole(key)
  }

  walk(program, (node) => {
    if (node.type !== 'MemberExpression') return
    const via = hostRef(node['object'] as AnyNode)
    if (!via) return
    const key = propertyName(node, constants)
    if (key === null) {
      if (via === 'param') computedOnParam += 1
      else computed += 1
    } else if (!allowed.has(key)) {
      ;(via === 'param' ? unknownOnParam : unknown).add(key)
    } else {
      read.add(key)
      if (modules.has(key)) useOf(key, node)
    }
  })

  const imports: Record<string, readonly string[] | '*'> = {}
  for (const [key, value] of names) {
    imports[key] = value === '*' ? '*' : [...value].sort()
  }
  return {
    read,
    unknown,
    unknownOnParam,
    computed,
    computedOnParam,
    imports,
  }
}

function analyseBundle(
  source: string,
  options?: CheckOptions,
): BundleCheckResult {
  const problems: BundleCheckProblem[] = []
  const seen = new Set<string>()
  // Every area starts as "ran, found nothing" and is downgraded by its own
  // findings, so the summary cannot drift from the problem list (AGL-1087).
  const status = new Map<BundleCheckId, BundleCheckStatus>(
    CHECK_ORDER.map((id) => [id, 'pass']),
  )
  const details = new Map<BundleCheckId, string>()
  const add = (
    level: BundleCheckProblem['level'],
    check: BundleCheckId,
    message: string,
  ) => {
    if (level === 'error') status.set(check, 'fail')
    else if (status.get(check) === 'pass') status.set(check, 'question')
    if (seen.has(message) || seen.size >= MAX_PROBLEMS) return
    seen.add(message)
    problems.push({ level, message, check })
  }
  /**
   * Mark the areas that never ran, so they cannot read as clean. A row that
   * already failed keeps its failure: the connections schema is judged before
   * the bundle is parsed, and an unparseable bundle must not hide it.
   */
  const unknownFrom = (...ids: BundleCheckId[]) => {
    for (const id of ids) if (status.get(id) !== 'fail') status.set(id, 'unknown')
  }

  // Declared connections (AGL-4193): the schema first, since it needs no
  // parse; the comparison with the bundle's calls runs once they are known.
  let connections: PluginConnectionDeclaration[] | null = null
  if (options?.declaredConnections !== undefined) {
    const verdict = validatePluginConnections(options.declaredConnections)
    if (verdict.ok === false) {
      add('error', 'connections', `the manifest's connections are refused: ${verdict.error}`)
    } else {
      connections = verdict.value
      details.set(
        'connections',
        connections.length
          ? `declares ${connections.map((connection) => connection.id).join(', ')}`
          : 'declares none',
      )
    }
  }
  const summarise = (): BundleCheckSummary[] =>
    CHECK_ORDER.map((id) => ({
      id,
      label: CHECK_LABELS[id],
      status: status.get(id) ?? 'unknown',
      ...(details.has(id) ? { detail: details.get(id) } : {}),
    }))

  const maxBytes = options?.maxBytes ?? MAX_PLUGIN_BUNDLE_BYTES
  const bytes = new TextEncoder().encode(source).byteLength
  details.set('size', `${bytes.toLocaleString('en-US')} bytes of ${maxBytes.toLocaleString('en-US')}`)
  if (bytes === 0) {
    add('error', 'size', 'bundle is empty')
    unknownFrom(
      'parse',
      'entry',
      'self-contained',
      'host-abi',
      'code-execution',
      'globals',
      'storage',
      'dynamic-import',
      'network',
      'obfuscation',
      'contributions',
      'credentials',
      'connections',
    )
    return {
      ok: false,
      problems,
      checks: summarise(),
      exports: { register: false, registerApi: false },
      contributions: NOTHING_DETECTED,
    }
  }
  if (bytes > maxBytes) {
    add('error', 'size', `bundle is ${bytes} bytes (limit ${maxBytes})`)
  }

  const parseOptions: Options = {
    ecmaVersion: 'latest',
    sourceType: 'module',
    allowHashBang: true,
    allowAwaitOutsideFunction: true,
  }
  let program: AnyNode
  try {
    program = parse(source, parseOptions) as unknown as AnyNode
  } catch (error) {
    // Unparseable means unanalysable, and the loader would fail on it too.
    // Nothing else ran, and saying so is the whole point of `unknown`: a
    // bundle nobody could read must not show nine green rows.
    add(
      'error',
      'parse',
      `bundle does not parse as an ES module: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
    unknownFrom(
      'entry',
      'self-contained',
      'host-abi',
      'code-execution',
      'globals',
      'storage',
      'dynamic-import',
      'network',
      'obfuscation',
      'contributions',
      'credentials',
      'connections',
    )
    return {
      ok: false,
      problems,
      checks: summarise(),
      exports: { register: false, registerApi: false },
      contributions: NOTHING_DETECTED,
    }
  }

  // Names bound to a global, so `const g = globalThis; g['ev'+'al']` reads
  // as access on a global rather than on some object we know nothing about.
  const aliases = new Set<string>()
  const noteAlias = (name: unknown, init: AnyNode | null | undefined) => {
    if (typeof name !== 'string' || !init) return
    const roots: AnyNode[] =
      init.type === 'LogicalExpression'
        ? [init['left'] as AnyNode, init['right'] as AnyNode]
        : [init]
    for (const root of roots) {
      if (
        root?.type === 'Identifier' &&
        GLOBAL_ROOTS.has(root['name'] as string)
      ) {
        aliases.add(name)
      }
    }
  }
  // Local name -> the constant string it holds (AGL-1093).
  //
  // A binding is only usable when the whole tree agrees on it: declared once,
  // never assigned again, and never a parameter or another binder anywhere.
  // Any of those means the value at a given call site is a GUESS, and a guess
  // is how a checker starts making claims about code it did not read.
  const constants = new Map<string, string>()
  {
    const bound = new Map<string, AnyNode>()
    const poisoned = new Set<string>()
    const declared = new Set<string>()
    const poison = (name: unknown) => {
      if (typeof name === 'string') poisoned.add(name)
    }
    /** Every name a pattern binds — a parameter shadowing a constant is a
     * different variable, and resolving it to the outer value would be a
     * fabrication. */
    const poisonPattern = (node: AnyNode | null | undefined) => {
      if (!node) return
      if (node.type === 'Identifier') return poison(node['name'])
      for (const key of [
        'left',
        'argument',
        'properties',
        'elements',
        'value',
      ]) {
        const value = node[key]
        if (Array.isArray(value))
          value.forEach((item) => poisonPattern(item as AnyNode))
        else if (value) poisonPattern(value as AnyNode)
      }
    }
    walk(program, (node) => {
      if (node.type === 'VariableDeclarator') {
        const id = node['id'] as AnyNode
        if (id?.type === 'Identifier') {
          const name = id['name'] as string
          if (declared.has(name)) poison(name)
          declared.add(name)
          bound.set(name, node['init'] as AnyNode)
        } else {
          poisonPattern(id)
        }
      } else if (node.type === 'AssignmentExpression') {
        poisonPattern(node['left'] as AnyNode)
      } else if (node.type === 'UpdateExpression') {
        poisonPattern(node['argument'] as AnyNode)
      } else if (
        node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression'
      ) {
        ;((node['params'] ?? []) as AnyNode[]).forEach(poisonPattern)
        if ((node['id'] as AnyNode)?.type === 'Identifier')
          poison((node['id'] as AnyNode)['name'])
      } else if (node.type === 'CatchClause') {
        poisonPattern(node['param'] as AnyNode)
      } else if (
        node.type === 'ClassDeclaration' ||
        node.type === 'ClassExpression'
      ) {
        if ((node['id'] as AnyNode)?.type === 'Identifier')
          poison((node['id'] as AnyNode)['name'])
      }
    })
    // Two passes, so `const BASE = 'https://x'` then `BASE + '/y'` resolves.
    // A third buys almost nothing and each is a full re-read of the bindings.
    for (let pass = 0; pass < 2; pass += 1) {
      for (const [name, init] of bound) {
        if (poisoned.has(name) || constants.has(name)) continue
        const value = staticString(init, constants)
        if (value !== null) constants.set(name, value)
      }
    }
  }

  // Local name -> the callable it stands for (AGL-1090). `const f = fetch`,
  // `const d = globalThis.fetch`, `const {fetch: h} = globalThis`.
  const callableAliases = new Map<string, string>()
  /** The aliasable callable an initializer denotes, if any. */
  const callableFrom = (init: AnyNode | null | undefined): string | null => {
    if (!init) return null
    if (
      init.type === 'Identifier' &&
      ALIASABLE_CALLABLES.has(init['name'] as string)
    ) {
      return init['name'] as string
    }
    // `globalThis.fetch` / `window['fe' + 'tch']` — the property is what the
    // name will stand for, and only when the object is a global (an unknown
    // object's `.fetch` is somebody else's method).
    if (init.type === 'MemberExpression') {
      const property = propertyName(init)
      const object = init['object'] as AnyNode
      if (
        property &&
        ALIASABLE_CALLABLES.has(property) &&
        object?.type === 'Identifier' &&
        (GLOBAL_ROOTS.has(object['name'] as string) ||
          aliases.has(object['name'] as string))
      ) {
        return property
      }
    }
    return null
  }
  const noteCallableAlias = (
    id: AnyNode | null | undefined,
    init: AnyNode | null | undefined,
  ) => {
    if (!id) return
    if (id.type === 'Identifier') {
      const callable = callableFrom(init)
      if (callable) callableAliases.set(id['name'] as string, callable)
      return
    }
    // `const { fetch } = globalThis` and `const { fetch: h } = globalThis`.
    if (id.type === 'ObjectPattern' && init) {
      const fromGlobal =
        init.type === 'Identifier' &&
        (GLOBAL_ROOTS.has(init['name'] as string) ||
          aliases.has(init['name'] as string))
      if (!fromGlobal) return
      for (const property of (id['properties'] ?? []) as AnyNode[]) {
        const key = property['key'] as AnyNode
        const value = property['value'] as AnyNode
        const name =
          key?.type === 'Identifier' ? (key['name'] as string) : staticString(key)
        if (
          name &&
          ALIASABLE_CALLABLES.has(name) &&
          value?.type === 'Identifier'
        ) {
          callableAliases.set(value['name'] as string, name)
        }
      }
    }
  }

  // Global-object aliases first, as a complete pass: the callable pass below
  // resolves `g.fetch` against them, and walk order is not source order.
  walk(program, (node) => {
    if (node.type === 'VariableDeclarator') {
      const id = node['id'] as AnyNode
      if (id?.type === 'Identifier')
        noteAlias(id['name'], node['init'] as AnyNode)
    } else if (
      node.type === 'AssignmentExpression' &&
      node['operator'] === '='
    ) {
      const left = node['left'] as AnyNode
      if (left?.type === 'Identifier')
        noteAlias(left['name'], node['right'] as AnyNode)
    }
  })
  walk(program, (node) => {
    if (node.type === 'VariableDeclarator') {
      noteCallableAlias(node['id'] as AnyNode, node['init'] as AnyNode)
    } else if (
      node.type === 'AssignmentExpression' &&
      node['operator'] === '='
    ) {
      noteCallableAlias(node['left'] as AnyNode, node['right'] as AnyNode)
    }
  })

  const isGlobalRef = (node: AnyNode | null | undefined): boolean =>
    !!node &&
    node.type === 'Identifier' &&
    (GLOBAL_ROOTS.has(node['name'] as string) ||
      aliases.has(node['name'] as string))

  const declared = options?.declaredNetwork
  const allowlist = new Set(
    (declared ?? []).map((origin) => {
      try {
        return new URL(origin).origin
      } catch {
        return origin
      }
    }),
  )
  for (const message of lookalikeDeclaredOrigins(declared ?? [])) {
    add('warning', 'network', message)
  }
  /** Level for a network finding: a claim only when we know what was declared. */
  const networkLevel: BundleCheckProblem['level'] = declared
    ? 'error'
    : 'warning'
  // What the bundle reaches for, so the summary row can SAY it (AGL-1087) —
  // "calls https://api.stripe.com, declared" is the line a reviewer would
  // otherwise open the bundle to get.
  const networkApis = new Set<string>()
  const networkOrigins = new Set<string>()
  let runtimeUrls = 0
  /** Origins handed to a callee the checker could not resolve (AGL-1090). */
  const unresolvedOrigins = new Set<string>()
  const noteNetwork = (api: string, urlArg: AnyNode | undefined) => {
    const origin = literalOrigin(urlArg, constants)
    networkApis.add(api)
    if (origin) networkOrigins.add(origin)
    else runtimeUrls += 1
    if (!declared) {
      add(
        'warning',
        'network',
        `bundle makes network calls (${api}) — check them against the ` +
          "manifest's declared network capability",
      )
      return
    }
    if (!allowlist.size) {
      add(
        networkLevel,
        'network',
        `bundle calls ${api} but the manifest declares no network ` +
          'capability — declare every origin under capabilities.network ' +
          '(the CSP blocks the rest at runtime)',
      )
      return
    }
    if (!origin) {
      add(
        'warning',
        'network',
        `${api} is called with a URL that is only known at runtime — it ` +
          'cannot be checked against the declared origins',
      )
      return
    }
    if (!allowlist.has(origin)) {
      add(
        networkLevel,
        'network',
        `${api} calls ${origin}, which the manifest does not declare ` +
          `(declared: ${[...allowlist].join(', ')})`,
      )
    }
  }

  /**
   * A call the checker could not resolve, given an absolute URL.
   *
   * Reported as a QUESTION, never a refusal: most of these are helpers, and
   * refusing every unrecognised call that mentions a URL would make the
   * verifier useless. But leaving them silent is what let the network row
   * claim "no network calls" over a bundle whose calls it simply could not
   * follow — and a URL to an origin the manifest never declared is exactly
   * what a reviewer should be pointed at.
   */
  const noteUnresolvedUrl = (
    name: string | null,
    urlArg: AnyNode | undefined,
  ) => {
    if (name && URL_TAKING_NON_CALLS.has(name)) return
    const origin = literalOrigin(urlArg, constants)
    if (!origin) return
    // A declared origin is consistent with the manifest and permitted by the
    // CSP, so there is no question to raise about it.
    if (allowlist.has(origin)) return
    unresolvedOrigins.add(origin)
    add(
      'warning',
      'network',
      `${name ? `${name}()` : 'a call'} is passed ${origin}, which the ` +
        'manifest does not declare — the checker could not tell whether it ' +
        'reaches the network, so read this call',
    )
  }

  let exportsRegister = false
  let exportsRegisterApi = false
  const noteExport = (name: unknown) => {
    if (name === 'register') exportsRegister = true
    else if (name === 'registerApi') exportsRegisterApi = true
  }

  let obfuscatedNames = 0

  walk(program, (node) => {
    switch (node.type) {
      // ---- entry exports + self-containment ----
      case 'ImportDeclaration':
        add(
          'error',
          'self-contained',
          'bundle has static imports — realm bundles must be self-contained ' +
            '(react/@aglyn/aglyn come from the host ABI; see the realm rollup ' +
            'template)',
        )
        break
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        if (node['source']) {
          add(
            'error',
            'self-contained',
            'bundle re-exports from another module — realm bundles must be ' +
              'self-contained (see the realm rollup template)',
          )
        }
        const declaration = node['declaration'] as AnyNode | null
        if (declaration) {
          if (declaration['id'])
            noteExport((declaration['id'] as AnyNode)['name'])
          for (const declarator of (declaration['declarations'] ??
            []) as AnyNode[]) {
            const id = declarator['id'] as AnyNode
            if (id?.type === 'Identifier') noteExport(id['name'])
          }
        }
        for (const specifier of (node['specifiers'] ?? []) as AnyNode[]) {
          const exported = specifier['exported'] as AnyNode
          noteExport(
            exported?.type === 'Identifier'
              ? exported['name']
              : staticString(exported),
          )
        }
        break
      }

      // ---- dynamic import ----
      case 'ImportExpression': {
        const specifier = staticString(node['source'] as AnyNode, constants)
        if (specifier === null) {
          add(
            'error',
            'dynamic-import',
            'dynamic import with a specifier computed at runtime is not ' +
              'allowed — the loader cannot know what would be fetched',
          )
        } else if (/^https?:/i.test(specifier)) {
          add(
            'error',
            'dynamic-import',
            'dynamic import of remote URLs is not allowed',
          )
        }
        break
      }

      // ---- calls ----
      case 'CallExpression':
      case 'NewExpression': {
        const callee = node['callee'] as AnyNode
        const args = (node['arguments'] ?? []) as AnyNode[]
        const written =
          callee?.type === 'Identifier'
            ? (callee['name'] as string)
            : callee?.type === 'MemberExpression'
              ? propertyName(callee, constants)
              : null
        // An alias resolves to what it stands for (AGL-1090), so `f(url)`
        // after `const f = fetch` is a fetch call.
        const name =
          (written && callableAliases.get(written)) ?? written ?? null

        if (name === 'eval')
          add('error', 'code-execution', 'eval() is not allowed')
        if (name === 'Function')
          add(
            'error',
            'code-execution',
            'the Function constructor is not allowed',
          )
        // `(()=>{}).constructor('return 1')()` — the Function constructor
        // reached through any function value, which is why the CALL is the
        // finding rather than the name `Function`.
        if (name === 'constructor' && callee?.type === 'MemberExpression')
          add(
            'error',
            'code-execution',
            'calling .constructor() is not allowed — it reaches the ' +
              'Function constructor from any function value',
          )
        if (name && NETWORK_CALLS.has(name)) noteNetwork(name, args[0])
        else if (name && NETWORK_CONSTRUCTORS.has(name))
          noteNetwork(name, node.type === 'NewExpression' ? args[0] : args[1])
        // Something we could not follow, handed an absolute URL (AGL-1090).
        // Not a refusal — it may be a helper, a logger, or a link — but the
        // network row must stop rendering "no network calls" over it.
        else noteUnresolvedUrl(name, args[0])
        break
      }

      // ---- member access ----
      case 'MemberExpression': {
        const object = node['object'] as AnyNode
        const name = propertyName(node, constants)
        if (isGlobalRef(object) && name === null) {
          add(
            'error',
            'globals',
            `computed property access on ${
              (object['name'] as string) || 'a global'
            } is not allowed — a property chosen at runtime cannot be ` +
              'reviewed',
          )
          break
        }
        // Property names only mean anything on a global: `response.cookie`
        // and `state.localStorage` are somebody else's object.
        if (name === 'cookie' && isGlobalRef(object))
          add('error', 'storage', 'document.cookie access is not allowed')
        if (name && STORAGE_NAMES.has(name) && isGlobalRef(object))
          add(
            'error',
            'storage',
            'browser storage access is not allowed (use host-mediated data)',
          )
        if (name === 'eval' && isGlobalRef(object))
          add('error', 'code-execution', 'eval() is not allowed')
        break
      }

      // ---- bare references ----
      case 'Identifier': {
        const name = node['name'] as string
        if (STORAGE_NAMES.has(name))
          add(
            'error',
            'storage',
            'browser storage access is not allowed (use host-mediated data)',
          )
        if (OBFUSCATED_NAME.test(name)) obfuscatedNames += 1
        break
      }

      // ---- obfuscation ----
      case 'Literal': {
        const value = node['value']
        if (
          typeof value === 'string' &&
          value.length >= MIN_SUSPICIOUS_BASE64 &&
          BASE64_BLOB.test(value)
        ) {
          add(
            'warning',
            'obfuscation',
            `bundle embeds a ${value.length}-character base64 literal — ` +
              'decode it before approving',
          )
        }
        break
      }
      default:
        break
    }
  })

  if (!exportsRegister && !exportsRegisterApi) {
    add(
      'error',
      'entry',
      'bundle exports neither register(host) nor registerApi() — ' +
        'nothing for the loader to call',
    )
  }

  if (obfuscatedNames >= MIN_OBFUSCATED_NAMES) {
    add(
      'warning',
      'obfuscation',
      `bundle uses ${obfuscatedNames} machine-obfuscated identifiers ` +
        '(_0x… naming) — minifiers do not produce these',
    )
  }
  const longestLine = source
    .split('\n')
    .reduce((longest, line) => Math.max(longest, line.length), 0)
  if (longestLine > MAX_READABLE_LINE) {
    add(
      'warning',
      'obfuscation',
      `bundle has a single ${longestLine}-character line — nothing on it ` +
        'can be read in review; ask for a readable build or a source map',
    )
  }

  details.set(
    'entry',
    [
      exportsRegister ? 'register(host)' : null,
      exportsRegisterApi ? 'registerApi()' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'none',
  )

  // What the network check actually saw. Without the manifest it saw the
  // calls but could not judge them, and that is `unknown`, not a pass — the
  // row a reviewer must not read as "checked and fine".
  if (!declared) {
    if (networkApis.size) {
      status.set('network', 'unknown')
      details.set(
        'network',
        `calls ${[...networkApis].join(', ')} — no declared origins were ` +
          'supplied, so nothing was compared',
      )
    } else {
      details.set('network', 'no network calls')
    }
  } else if (!networkApis.size) {
    details.set(
      'network',
      unresolvedOrigins.size
        ? `no resolved network calls, but ${[...unresolvedOrigins].join(', ')} ` +
            'is passed to a call the checker could not follow'
        : 'no network calls',
    )
  } else {
    const origins = networkOrigins.size
      ? [...networkOrigins]
          .map((origin) =>
            allowlist.has(origin) ? `${origin} (declared)` : `${origin} (NOT declared)`,
          )
          .join(', ')
      : ''
    details.set(
      'network',
      [
        `calls ${[...networkApis].join(', ')}`,
        origins,
        runtimeUrls
          ? `${runtimeUrls} call(s) with a URL only known at runtime`
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
    )
  }

  const abi = hostAbiReads(program, constants, isGlobalRef)
  for (const key of abi.unknown) {
    add(
      'error',
      'host-abi',
      `bundle reads "${key}" from the host, which provides only ` +
        `${PLUGIN_HOST_ABI_KEYS.join(', ')} — it would be undefined on every site`,
    )
  }
  for (const key of abi.unknownOnParam) {
    add(
      'warning',
      'host-abi',
      `register() reads "${key}" from its host argument, which provides only ` +
        `${PLUGIN_HOST_ABI_KEYS.join(', ')} — it will be undefined`,
    )
  }
  if (abi.computedOnParam) {
    add(
      'warning',
      'host-abi',
      `register() reads its host argument by a key chosen at runtime ` +
        `(${abi.computedOnParam}×)`,
    )
  }
  if (abi.computed) {
    add(
      'error',
      'host-abi',
      `bundle reads the host by a key chosen at runtime (${abi.computed}×) — ` +
        'a lookup that cannot be named cannot be reviewed',
    )
  }
  // Each name the bundle reads from a host module must be one the host holds
  // (AGL-3392): core's realm plugin surface, or the whole of the others.
  for (const key of PLUGIN_HOST_MODULE_KEYS) {
    const read = abi.imports[key]
    if (!read) continue
    const holds = REALM_HOST_SURFACE_NAMES[key]
    if (read === '*') {
      if (key === 'aglyn') {
        add(
          'warning',
          'host-abi',
          'uses @aglyn/aglyn as a namespace value — only the realm plugin ' +
            'surface is on the host, so any other name read through it is ' +
            'undefined; import what you use by name',
        )
      }
      continue
    }
    let missing = read.filter((name) => !holds.has(name))
    // The console's host also holds what a console page or widget is built
    // from (AGL-4288). A bundle that contributes to the console may read
    // those; a site element reading one would find nothing on a site.
    const console_ = options?.declaredContributions?.console
    if (key === 'mui' && console_ && missing.length) {
      const consoleOnly = missing.filter((name) => REALM_HOST_SURFACE_NAMES.muiConsole.has(name))
      if (consoleOnly.length) {
        add(
          'warning',
          'host-abi',
          `reads ${consoleOnly.join(', ')} from the host's mui, which only the console holds — ` +
            'use them in console pages and widgets, never in a site element',
        )
        missing = missing.filter((name) => !consoleOnly.includes(name))
      }
    }
    if (missing.length) {
      add(
        'error',
        'host-abi',
        `reads ${missing.join(', ')} from the host's ${key}, which does not ` +
          `hold ${missing.length === 1 ? 'it' : 'them'}` +
          (key === 'aglyn'
            ? ' — only the realm plugin surface of @aglyn/aglyn is on the host'
            : ''),
      )
    }
  }
  details.set(
    'host-abi',
    abi.read.size ? `reads ${[...abi.read].sort().join(', ')}` : 'reads nothing by name',
  )

  if (options?.declaredConnections === undefined) {
    // No manifest: a bundle that calls nothing reaches no connection's host
    // either, which is a pass; one that calls something was not compared.
    if (networkOrigins.size || unresolvedOrigins.size || runtimeUrls) {
      status.set('connections', 'unknown')
      details.set('connections', 'no declared connections were supplied, so the calls were not compared')
    } else {
      details.set('connections', 'no network calls')
    }
  }
  compareConnections({
    connections,
    calledOrigins: [...networkOrigins, ...unresolvedOrigins],
    declaredNetwork: declared ?? [],
    add,
    details,
  })

  const detected = detectRegistrations(program, constants)
  for (const message of credentialInputsIn(program, constants)) {
    add('warning', 'credentials', message)
  }
  compareContributions(detected, options, add, details, (check) =>
    status.set(check, 'unknown'),
  )

  return {
    ok: !problems.some((problem) => problem.level === 'error'),
    problems,
    checks: summarise(),
    exports: { register: exportsRegister, registerApi: exportsRegisterApi },
    contributions: detected,
  }
}

/**
 * A connection's hosts are the platform's (AGL-4193). The platform calls them
 * with the site's token; the plugin's own code never holds one, so a bundle
 * that calls a connection's API, token or authorization host itself — or
 * declares one under `capabilities.network`, which is the same reach — is
 * trying to do in the browser what the declaration exists to keep on the
 * server. Refused, with the host named.
 */
function compareConnections(input: {
  connections: PluginConnectionDeclaration[] | null
  calledOrigins: string[]
  declaredNetwork: string[]
  add: (level: BundleCheckProblem['level'], check: BundleCheckId, message: string) => void
  details: Map<BundleCheckId, string>
}): void {
  const { connections } = input
  if (!connections?.length) return
  const hostOf = (origin: string): string | null => {
    try {
      return new URL(origin).hostname.toLowerCase()
    } catch {
      return null
    }
  }
  const owner = (host: string): PluginConnectionDeclaration | undefined =>
    connections.find(
      (connection) =>
        connection.apiHosts.some((pattern) => pluginConnectionHostMatches(pattern, host)) ||
        pluginConnectionEndpointHosts(connection).includes(host),
    )
  const flagged = new Set<string>()
  for (const origin of input.calledOrigins) {
    const host = hostOf(origin)
    const connection = host ? owner(host) : undefined
    if (!host || !connection || flagged.has(host)) continue
    flagged.add(host)
    input.add(
      'error',
      'connections',
      `the bundle calls ${origin}, a host of the declared connection "${connection.id}" — ` +
        'the platform makes those calls with the site’s token, and plugin code never can',
    )
  }
  for (const origin of input.declaredNetwork) {
    const host = hostOf(origin)
    const connection = host ? owner(host) : undefined
    if (!host || !connection || flagged.has(host)) continue
    flagged.add(host)
    input.add(
      'error',
      'connections',
      `capabilities.network declares ${origin}, a host of the declared connection "${connection.id}" — ` +
        'remove it: the platform calls that host, the plugin never does',
    )
  }
}

/**
 * Run the checks over a bundle. NEVER throws (AGL-1094).
 *
 * The publish route calls this directly, so an unexpected failure in here
 * used to mean a 500 and no explanation for the publisher — and in the review
 * sweep it looked exactly like a missing artifact, which sent the
 * investigation to the storage bucket instead of to this file. A checker that
 * cannot analyse a bundle has an answer: say so, in the verdict, as an error.
 */
export function checkPluginBundle(
  source: string,
  options?: CheckOptions,
): BundleCheckResult {
  try {
    return analyseBundle(source, options)
  } catch (error) {
    return {
      ok: false,
      problems: [
        {
          level: 'error',
          check: 'parse',
          message:
            'the verifier failed on this bundle — treat it as unchecked and ' +
            `report it: ${
              error instanceof Error ? error.message : String(error)
            }`,
        },
      ],
      checks: CHECK_ORDER.map((id) => ({
        id,
        label: CHECK_LABELS[id],
        status: id === 'parse' ? 'fail' : 'unknown',
      })),
      exports: { register: false, registerApi: false },
      contributions: NOTHING_DETECTED,
    }
  }
}
