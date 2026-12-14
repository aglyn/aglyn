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

import { sanitizeAuthorHtml } from '@aglyn/aglyn/app-utils/author-html'
import { isFormInputNode } from '@aglyn/aglyn/app-utils/forms'
import {
  formatBytes,
  measureNodeMap,
  nodeMapBytes,
} from '@aglyn/aglyn/app-utils/measure-node-map'
import {
  MEDIA_CDN_VARIANT_WIDTHS,
  parseMediaRef,
} from '@aglyn/aglyn/app-utils/media-ref'
import { ESTIMATED_PAGE_TRANSFER_BYTES } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { createIdUrlSafe } from '@aglyn/aglyn/foundation/constants/app'
import { videoEmbedOf, videoEmbedPosterSrc } from '@aglyn/aglyn/plugin-manager/video-embed-provider'
import { FREE_AI_TASTE_CREDITS_PER_MONTH } from '../plan-entitlements'
import {
  REUSABLE_INSTANCE_COMPONENT_ID,
  REUSABLE_INSTANCE_PROP_VALUES_KEY,
} from '@aglyn/aglyn/app-utils/reusable-component-keys'
import { parseBreakpointSpan } from '@aglyn/shared-data-enums/breakpoint-span'
import { renderEmailHtml } from '@aglyn/shared-util-email/email-render'
import {
  AI_BUILD_PLAN_CREATION_NOUNS,
  AI_BUILD_PLAN_EMBED_HOST_NAMES,
  AI_BUILD_PLAN_LIMITS,
  AI_PLAN_ASKS_FOR_VIDEO,
  aiEmbedHostOf,
  aiEmbedVideoKey,
  AI_PLAN_DATASET_ITEM_OP,
  aiPlanCreateFor,
  aiPlanFormDatasetNames,
  aiPlanItemFor,
  aiPlanSlugKey,
  aiPlanUndeclaredRefs,
  isAiPlanNewRef,
  type AiBuildPlan,
  type AiBuildPlanCreateKind,
  type AiBuildPlanEmbed,
  type AiBuildPlanRecord,
  type AiBuildPlanSection,
  type AiPlanUndeclaredRef,
} from '../model/ai-build-plan'
import {
  aiCreationNoun,
  aiPlanCanPlaceForm,
  aiPlanUncreatable,
  aiPlanUncreatableKind,
  type AiPlanCapabilities,
} from '../model/ai-plan-capabilities'
import type { AiSiteInventory } from '../model/ai-site-inventory'
import {
  aiFreeSiteSectionsWithin,
  aiSiteHomeMinSections,
  aiSitePlanIsHome,
  aiSiteSectionShowsWork,
} from '../model/ai-site-job'
import { aiLayoutIsShopPage, aiLayoutShopGridSection } from '../layout-language/ai-layout-listings'
import { aiStorefrontSays } from '../layout-language/ai-layout-storefront'
import {
  AI_INSTANCE_REF_PROP,
  validateAiNodeTree,
  type AiNodeTreeContext,
  type AiNodeTreeResult,
} from './ai-node-tree'
import { AI_PAGE_SCROLL_TO_PROP, aiPageLinkTarget, aiStoredPlayTargets, aiStoredScrollTargets, isAiFragmentHref } from './ai-page-links'
import {
  AI_EMAIL_CLIP_BYTES,
  AI_OUTPUT_BUDGETS,
  AI_OUTPUT_SURFACE,
  AI_TEXT_LIMITS,
  isHeadlineVariant,
  type AiBudgetMetric,
  type AiLoadEstimate,
  type AiOutputKind,
} from './ai-palette'
import { AI_PALETTE, AI_SX_TOKENS } from './ai-palette.generated'
import {
  aiIsOnlyPlaceholders,
  aiPlaceholderTokens,
  type AiPlaceholderOptions,
  type AiPlaceholderToken,
} from './ai-placeholder-tokens'

/**
 * The building doctrine's validators (AGL-2935): the rules a generated
 * document is held to, each checked by code rather than asked of a prompt.
 *
 * A generator's system prompt carries the doctrine (`ai-doctrine.ts`), and a
 * model mostly follows it. "Mostly" is what these are for. Every tree and
 * every plan passes through them inside `runValidatedGeneration`; a finding
 * is a VIOLATION that names its rule and says, in a sentence a customer can
 * read, what was refused and what to do instead. The runtime re-asks the
 * model once with the findings, and stops for a person when the second
 * answer still breaks one.
 *
 * Trees are checked AFTER `validateAiNodeTree` (AGL-2905) has admitted them,
 * never instead of it: the palette validator decides what may be stored at
 * all, and these decide whether it was built the way a careful author would
 * build it. Plans are checked against the site inventory, which is where
 * "reuse before create" becomes checkable.
 *
 * Rule 17 is a MEASUREMENT, in the platform's existing units: the stored
 * node map in the bytes the save counts (`nodeMapBytes`), images at the size
 * the media library recorded, an email's HTML as the send path renders it,
 * and a page's load on top of the page weight the platform already measured.
 * Nothing here invents a second measure of a page.
 */

export type AiDoctrineRuleNumber =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17

/** Each rule's title, in the words the proposal and the docs page use. */
export const AI_DOCTRINE_RULES: Readonly<Record<AiDoctrineRuleNumber, string>> = {
  1: 'Repeats become one reusable component',
  2: 'Site-wide regions live in the layout',
  3: 'Forms are built on the Forms page, then placed',
  4: 'Similar pages share one template',
  5: 'Colors, spacing and type come from the theme',
  6: 'Emails use the brand',
  7: 'Reuse before creating',
  8: 'Data is bound, not typed',
  9: 'Images come from the media library, with alt text',
  10: 'Navigation and SEO travel with a page',
  11: 'One main landmark and an ordered outline',
  12: "Responsive by the theme's breakpoints",
  13: 'Drafts only',
  14: 'Your voice, with no filler copy',
  15: 'Start from a duplicate of the nearest thing',
  16: 'The smallest document that does the job',
  17: 'A measured budget for every output',
}

export const AI_DOCTRINE_RULE_NUMBERS = Object.keys(AI_DOCTRINE_RULES).map(
  Number,
) as AiDoctrineRuleNumber[]

export interface AiDoctrineViolation {
  /**
   * The rule broken; `null` when the answer could not be read as the output
   * at all, or asks for what its job does not build rather than breaking a
   * building rule.
   */
  rule: AiDoctrineRuleNumber | null
  /** Stable per finding, for specs and logs. */
  code: string
  /** One customer-safe sentence: what was refused and what to do instead. */
  message: string
  /** What the model is told beyond `message`, when the validator's own words say more. */
  detail?: string
  /** Offending nodes, by the ids of the tree that was checked. */
  nodeIds?: string[]
  /** Offending plan entries or answer fields, as `screens[1].sections[2]`. */
  paths?: string[]
  /** Rule 17: the measured figure against its budget. */
  figure?: { metric: AiBudgetMetric; value: number; budget: number }
}

/** A violation as one line: the rule's number and title, then its sentence. */
export function aiDoctrineViolationText(violation: AiDoctrineViolation): string {
  return violation.rule === null
    ? violation.message
    : `Rule ${violation.rule} (${AI_DOCTRINE_RULES[violation.rule]}): ${violation.message}`
}

/** Who the copy is framed for; agency and enterprise copy holds to the judgment-word rule. */
export type AiCopyFraming = 'agency' | 'enterprise' | null

// ── Trees ────────────────────────────────────────────────────────────────

export interface AiDoctrineNode {
  componentId: string
  props?: Record<string, unknown>
  sx?: Record<string, unknown>
  nodes?: string[]
}

/** A validated flat node map, as `validateAiNodeTree` returns it. */
export interface AiDoctrineTree {
  rootId: string
  nodes: Record<string, AiDoctrineNode>
}

/** What a library asset records about itself, for the image weight. */
export interface AiAssetFacts {
  sizeBytes?: number
  width?: number
  height?: number
}

export interface AiDoctrineTreeContext extends AiNodeTreeContext {
  /** The brand an email is held to: palette path → color, and the families. */
  brand?: { colors: Record<string, string>; fonts: string[] } | null
  /** Placed library assets by media id. */
  assets?: Record<string, AiAssetFacts>
  /**
   * The third-party players the confirmed plan lists for this output
   * (AGL-3433): a Video embed is admitted only where one is listed, playing
   * the link the brief gave or none. Absent or empty admits none.
   */
  plannedEmbeds?: readonly Pick<AiBuildPlanEmbed, 'host' | 'url'>[]
  framing?: AiCopyFraming
  /**
   * Whether the workspace keeps reusable components (AGL-3030). `false`
   * draws a repeated block where it repeats. Absent is `true`, the doctrine
   * whole. Forms do not read it: a form is a saved form placed by its id on
   * every plan, counted against `formsPerHost`, or none (AGL-3596).
   */
  reusableComponents?: boolean
  /**
   * A page the layout language compiled (AGL-3660), whose picture cards — a
   * picture over its title and words, one to a cell of a grid — the compiler
   * draws from the site's design. Rule 1 asks no component of those cards;
   * every other repeat on the page is still held to it. The page half of the
   * plan capability of the same name (`AiPlanCapabilities.repeatsCompiled`,
   * AGL-3616), which spares a build's plan a component for a section's items:
   * the plan leaves them to the compiler, and this lets the page it compiles
   * draw them.
   */
  repeatsCompiled?: boolean
  /**
   * The page is its owner's own words, brought in from their website word for
   * word (AGL-4084). Rule 8 does not ask for a dataset for its lists, which
   * are the source's, and rule 14's copy checks (filler, placeholders,
   * unfinished lines) judge copy a generator wrote, never the owner's. Nor
   * does rule 1 ask a component of its repeats (AGL-4107): its cards, steps
   * and questions are the source's, laid out as the source lays them out.
   */
  ownWords?: boolean
  /**
   * The page shows a video host's own still for a hosted film with no poster
   * (AGL-4140): a page brought in whose wave was stamped with
   * `release_video_embed_posters`. Rule 16 then passes such a film, which
   * loads no file before a press and has the host's still for a picture.
   */
  hostStills?: boolean
  /**
   * Lines a model reworded on a page of its owner's own words (AGL-4152).
   * Rule 14's filler, placeholder and judgment-word checks judge copy a
   * generator wrote, which `ownWords` sets aside; these lines are such copy,
   * so the checks run again over them. `true` judges all of the page's copy;
   * a list judges the copy that shows one of its lines, and never a line the
   * owner wrote that the rewrite left as it was.
   */
  rewritten?: boolean | readonly string[]
  /**
   * The site's home screens, by id (AGL-3056): the screen a link falls back
   * to when the site has none for what it promises. Absent: none is known.
   */
  homeScreenIds?: readonly string[]
  /**
   * The home pages' own titles (AGL-3760): a link home under one of them says
   * where it goes in the site's language, as "Inicio" does on a Spanish site.
   */
  homeLabels?: readonly string[]
  /**
   * The site's pages that place its form, by id (AGL-3729): where a link whose
   * words ask a visitor to get in touch (`aiAsksToGetInTouch`) does what it
   * says, even when that page is home. A guided start's café put its
   * pre-order form on Home, and its Menu page's "Request weekend pickup"
   * links there. Absent: none is known, and a link home is held to its words.
   */
  formScreenIds?: readonly string[]
  /**
   * The node as the model wrote it, by the id the checked tree gives it
   * (AGL-3078), for a tree that was stored before it is checked: a page
   * section is checked as part of the page, whose props the palette validator
   * has already read, and a value it could not read is absent there. Absent,
   * the tree the check is given is what the model wrote.
   */
  writtenNode?: (id: string) => unknown
  /**
   * The page's sections by their names in its plan, in order, where the tree
   * is a page a plan lays out (AGL-3097). A Button or a Screen Link may then go
   * to one of them, by `scrollTo` naming it or an `href` fragment its name's
   * words make up, which the page step writes as the platform's Scroll to
   * element interaction. Absent: a link goes only where its `screenId` or
   * `href` says.
   */
  pageSections?: readonly string[]
  /**
   * The section roots of the page, by id, where the tree checked is the page as
   * the page step stores it (AGL-3097): a link there that carries a Scroll to
   * element interaction to one of them, built or still to come, goes there.
   * Only a stored page is given them. The palette validator drops every
   * interaction a model writes before anything is stored, and an answer's own
   * are never read.
   */
  scrollTargetIds?: readonly string[]
}

/** One node of a walk: its id, its depth, and its ancestors' ids from the root down. */
export interface Visit {
  id: string
  node: AiDoctrineNode
  depth: number
  ancestors: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Every reachable node in document order, each once. Exported for a door's
 * own checks (`extend`), which read a tree the way these detectors do.
 */
export function walkTree(tree: AiDoctrineTree): Visit[] {
  const visits: Visit[] = []
  const seen = new Set<string>()
  const stack: Array<{ id: string; depth: number; ancestors: string[] }> = [
    { id: tree.rootId, depth: 0, ancestors: [] },
  ]
  while (stack.length) {
    const { id, depth, ancestors } = stack.pop() as (typeof stack)[number]
    const node = tree.nodes[id]
    if (!node || seen.has(id)) continue
    seen.add(id)
    visits.push({ id, node, depth, ancestors })
    const children = node.nodes ?? []
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ id: children[index], depth: depth + 1, ancestors: [...ancestors, id] })
    }
  }
  return visits
}

function displayName(componentId: string): string {
  return AI_PALETTE[componentId]?.displayName ?? componentId
}

/** The HTML element a node was told to render as. */
function elementOf(node: AiDoctrineNode | undefined): string {
  const value = node?.props?.['component'] ?? node?.props?.['element']
  return typeof value === 'string' ? value : ''
}

function hasAncestor(
  tree: AiDoctrineTree,
  visit: Visit,
  test: (node: AiDoctrineNode) => boolean,
): boolean {
  return visit.ancestors.some((id) => {
    const node = tree.nodes[id]
    return node ? test(node) : false
  })
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function listNames(ids: string[], tree: AiDoctrineTree): string {
  const names = unique(ids.map((id) => displayName(tree.nodes[id]?.componentId ?? '')))
  return names.length <= 1
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// Rule 1 and rule 8 read the same index: which subtrees share a shape.

/** Below this, a repeat is a row of buttons, not a block worth a component. */
export const AI_REPEAT_MIN_NODES = 3
/** Rule 1: a block on one page this many times is a component. */
export const AI_REPEAT_MIN_COUNT = 3
/** Rule 1 across pages: a block this large on two pages is a component. */
export const AI_REPEAT_ACROSS_PAGES_MIN_NODES = 5
/** Rule 8: a hand-typed list this long is data. */
export const AI_TYPED_LIST_MIN_ITEMS = 8

interface ShapeIndex {
  visits: Visit[]
  shapeOf: Map<string, string>
  sizeOf: Map<string, number>
}

/**
 * A subtree's shape: element ids, the prop NAMES it sets, and the values of
 * the props that change structure (enums, switches, numbers) — but never the
 * values of copy, links or media, which is what differs between the twelve
 * cards that should have been one component.
 */
function indexShapes(tree: AiDoctrineTree): ShapeIndex {
  const shapeOf = new Map<string, string>()
  const sizeOf = new Map<string, number>()
  const visits = walkTree(tree)
  for (let index = visits.length - 1; index >= 0; index -= 1) {
    const { id, node } = visits[index]
    const schema = AI_PALETTE[node.componentId]?.propsSchema.properties ?? {}
    const props = Object.keys(node.props ?? {})
      .sort()
      .map((key) => {
        const declared = schema[key]
        const structural =
          Boolean(declared?.enum) ||
          declared?.type === 'boolean' ||
          declared?.type === 'number' ||
          declared?.type === 'integer'
        return structural ? `${key}=${String(node.props?.[key])}` : key
      })
      .join(',')
    const children = (node.nodes ?? []).filter((child) => shapeOf.has(child))
    shapeOf.set(
      id,
      `${node.componentId}(${props})[${children.map((child) => shapeOf.get(child)).join('|')}]`,
    )
    sizeOf.set(id, 1 + children.reduce((sum, child) => sum + (sizeOf.get(child) ?? 0), 0))
  }
  return { visits, shapeOf, sizeOf }
}

/** Whether a node sits inside a collection repeater, whose child is authored once and repeated by data. */
function repeatedByData(tree: AiDoctrineTree, visit: Visit): boolean {
  return hasAncestor(tree, visit, (node) => node.componentId === 'collectionEntries')
}

/**
 * Shapes that repeat at least `minCount` times, reported only where they are
 * the outermost repeat: the header inside each of twelve cards repeats
 * because the card does, and the fix is the card. `groupOf` counts each
 * group's repeats apart; absent, the whole tree is one group.
 */
function repeatedShapes(
  tree: AiDoctrineTree,
  index: ShapeIndex,
  minNodes: number,
  minCount: number,
  groupOf: (visit: Visit) => string = () => tree.rootId,
  skip: (visit: Visit) => boolean = () => false,
): Array<{ shape: string; ids: string[] }> {
  const byShape = new Map<string, string[]>()
  for (const visit of index.visits) {
    if (visit.id === tree.rootId) continue
    if ((index.sizeOf.get(visit.id) ?? 0) < minNodes) continue
    if (repeatedByData(tree, visit) || skip(visit)) continue
    const shape = JSON.stringify([groupOf(visit), index.shapeOf.get(visit.id)])
    byShape.set(shape, [...(byShape.get(shape) ?? []), visit.id])
  }
  const repeated = [...byShape.entries()].filter(([, ids]) => ids.length >= minCount)
  const repeatedIds = new Set(repeated.flatMap(([, ids]) => ids))
  const ancestorsOf = new Map(index.visits.map((visit) => [visit.id, visit.ancestors]))
  return repeated
    .filter(
      ([, ids]) =>
        !ids.every((id) => (ancestorsOf.get(id) ?? []).some((ancestor) => repeatedIds.has(ancestor))),
    )
    .map(([shape, ids]) => ({ shape, ids }))
}

/** Elements that frame and space what they hold, as rule 1 reads a frame. */
const REPEAT_FRAMES = new Set(['muiBox', 'muiStack', 'muiContainer', 'muiGrid', 'section', 'muiList'])

/**
 * What rule 1 does not call a block (AGL-3660), however like another it is:
 *
 *  - a part of the page's OUTLINE — anything holding a heading at h1 or h2.
 *    Three sections that each open with an h2 over a row of items share a
 *    shape because a page has sections, and a component cannot carry the
 *    page's outline: a heading inside one is no heading of the page.
 *  - a FRAME OF ITEMS — a Grid container, a List, or a Stack of like
 *    elements — and any frame that holds only such frames. What repeats in
 *    it is its items, which are judged on their own: two rows of three
 *    instances of two different components are not one block.
 *
 * So rule 1 still refuses three like cards, and the same card on two pages;
 * it no longer refuses a page for having more than two sections, or more than
 * two groups.
 */
function aiRepeatFrameOrSection(tree: AiDoctrineTree): (visit: Visit) => boolean {
  const memo = new Map<string, boolean>()
  const childrenOf = (id: string) => (tree.nodes[id]?.nodes ?? []).filter((child) => tree.nodes[child])
  const holdsOutline = (id: string): boolean => {
    const node = tree.nodes[id]
    const level = node ? aiHeadingLevel(node) : null
    return (level !== null && level <= 2) || childrenOf(id).some(holdsOutline)
  }
  const itemFrame = (id: string): boolean => {
    const node = tree.nodes[id]
    if (!node) return false
    if (node.componentId === 'muiGrid' && node.props?.['container'] === true) return true
    if (node.componentId === 'muiList') return true
    const children = childrenOf(id)
    // A Stack of like blocks — cards, rows, panels — and never of lines of text.
    const kinds = new Set(children.map((child) => tree.nodes[child].componentId))
    return (
      node.componentId === 'muiStack' &&
      children.length >= 2 &&
      kinds.size === 1 &&
      children.every((child) => (tree.nodes[child].nodes ?? []).length > 0)
    )
  }
  const parentOf = new Map<string, string>()
  for (const [id, node] of Object.entries(tree.nodes)) for (const child of node?.nodes ?? []) parentOf.set(child, id)
  const exempt = (id: string): boolean => {
    const known = memo.get(id)
    if (known !== undefined) return known
    const node = tree.nodes[id]
    const children = childrenOf(id)
    const parent = parentOf.get(id)
    const result =
      // An item of a frame is an item, whatever heading it carries.
      (holdsOutline(id) && !(parent !== undefined && itemFrame(parent))) ||
      itemFrame(id) ||
      (!!node && REPEAT_FRAMES.has(node.componentId) && children.length > 0 && children.every(exempt))
    memo.set(id, result)
    return result
  }
  return (visit) => exempt(visit.id)
}

/**
 * Rule 1. A block repeated on one page, or a block this page shares with
 * another page generated beside it, is one component placed as instances.
 *
 * A workspace that keeps no reusable components can place no instance, so
 * there a repeated block is drawn where it repeats, and nothing is refused.
 */
export function detectRepeatedSubtrees(
  tree: AiDoctrineTree,
  otherPages: readonly AiDoctrineTree[] = [],
  context: Pick<AiDoctrineTreeContext, 'reusableComponents' | 'repeatsCompiled' | 'ownWords'> = {},
): AiDoctrineViolation[] {
  if (context.reusableComponents === false) return []
  // A page brought in repeats what its source repeats (AGL-4107): its cards,
  // its steps and its questions are the source's own, drawn by the compiler,
  // and an import has no component of the source's to place them as.
  if (context.ownWords) return []
  const index = indexShapes(tree)
  /**
   * A compiled picture card (AGL-3660): a Stack that opens with its picture,
   * in a cell of a grid — or that cell, holding only the card. A storefront's
   * icon column (AGL-3676), a Stack that opens with its library icon, is the
   * compiler's the same way: no model writes an Icon on a page.
   */
  const card = (id: string | undefined): boolean => {
    const node = id === undefined ? undefined : tree.nodes[id]
    const first = node?.nodes?.[0]
    const opens = first === undefined ? undefined : tree.nodes[first]?.componentId
    return node?.componentId === 'muiStack' && (opens === 'image' || opens === 'icon')
  }
  const pictureCard = (id: string): boolean => {
    const node = tree.nodes[id]
    if (node?.componentId === 'muiGrid' && node.props?.['container'] !== true) return node.nodes?.length === 1 && card(node.nodes[0])
    const parentId = index.visits.find((visit) => visit.id === id)?.ancestors.at(-1)
    return card(id) && parentId !== undefined && tree.nodes[parentId]?.componentId === 'muiGrid'
  }
  const violations: AiDoctrineViolation[] = repeatedShapes(
    tree,
    index,
    AI_REPEAT_MIN_NODES,
    AI_REPEAT_MIN_COUNT,
    // Counted within the band of the page it sits in (AGL-3660), as rule 8
    // counts a typed list: a heading over its words in the About band and in
    // the Services band are two parts of two stories, not one block placed twice.
    (visit) => [...visit.ancestors].reverse().find((id) => tree.nodes[id]?.componentId === 'section') ?? tree.rootId,
    aiRepeatFrameOrSection(tree),
  )
    .filter(({ ids }) => !(context.repeatsCompiled && ids.every(pictureCard)))
    .map(({ ids }) => {
    const name = displayName(tree.nodes[ids[0]].componentId)
    return {
      rule: 1,
      code: 'repeated-subtree',
      message: `The same ${name} block appears ${ids.length} times. Make it one reusable component with props for what changes, and place it ${ids.length} times.`,
      nodeIds: ids,
    }
  })
  if (otherPages.length) {
    const elsewhere = new Set<string>()
    for (const other of otherPages) {
      const otherIndex = indexShapes(other)
      for (const visit of otherIndex.visits) {
        if (visit.id === other.rootId) continue
        if ((otherIndex.sizeOf.get(visit.id) ?? 0) >= AI_REPEAT_ACROSS_PAGES_MIN_NODES) {
          elsewhere.add(otherIndex.shapeOf.get(visit.id) as string)
        }
      }
    }
    const shared = index.visits.filter(
      (visit) =>
        visit.id !== tree.rootId &&
        (index.sizeOf.get(visit.id) ?? 0) >= AI_REPEAT_ACROSS_PAGES_MIN_NODES &&
        elsewhere.has(index.shapeOf.get(visit.id) as string),
    )
    const sharedIds = new Set(shared.map((visit) => visit.id))
    const outermost = shared.filter((visit) => !visit.ancestors.some((id) => sharedIds.has(id)))
    for (const visit of outermost) {
      violations.push({
        rule: 1,
        code: 'repeated-across-pages',
        message: `This page and another share the same ${displayName(visit.node.componentId)} block. Make it one reusable component and place it on both.`,
        nodeIds: [visit.id],
      })
    }
  }
  return violations
}

/**
 * How many copies of one repeated thing a document shows, read as
 * generously as the tree allows (AGL-3024): the largest group of nodes the
 * shape index calls the same shape — the index rule 1 counts repeats with —
 * or, where a node's children outnumber that, its fan-out.
 *
 * GENEROUS ON PURPOSE. The one caller compares this against a count a plan
 * promised and speaks only when the count is SHORT, so every reading that
 * finds more items makes the check quieter, never louder: three cards whose
 * headings a hero's subtitle happens to match read as four and are let
 * through, and four cards laid out as two rows of two read as four either by
 * their shared shape or by the rows' fan-out. What it cannot do is find four
 * items in a document that holds three of everything.
 */
export function aiRepeatedItemCount(tree: AiDoctrineTree): number {
  const index = indexShapes(tree)
  const byShape = new Map<string, number>()
  let most = 0
  for (const visit of index.visits) {
    if (visit.id !== tree.rootId) {
      const shape = index.shapeOf.get(visit.id)
      if (shape) {
        const count = (byShape.get(shape) ?? 0) + 1
        byShape.set(shape, count)
        if (count > most) most = count
      }
    }
    const children = (visit.node.nodes ?? []).filter((id) => tree.nodes[id]).length
    if (children > most) most = children
  }
  return most
}

/** Whether a document draws its repeated items from a collection, which fills them at render. */
export function aiBindsRepeatedItems(tree: AiDoctrineTree): boolean {
  return walkTree(tree).some(({ node }) => node.componentId === 'collectionEntries')
}

const REGION_ELEMENTS = new Set(['header', 'footer', 'nav'])
const REGION_WORDS: Record<string, string> = {
  header: 'header',
  footer: 'footer',
  nav: 'navigation',
}

/**
 * The regions a layout is built out of, and how each one is found in a tree
 * (AGL-3024): the landmark elements it may be written as, and the palette
 * elements that ARE one wherever they appear.
 *
 * A CLOSED vocabulary, because it is what a plan's promise of a region is
 * checked against: a planner naming a region outside it has promised
 * something no check can find, which the plan rules refuse rather than let
 * pass as built.
 */
export const AI_LAYOUT_REGIONS = {
  header: { elements: ['header'], componentIds: ['muiAppBar'] },
  nav: { elements: ['nav'], componentIds: [] },
  sidebar: { elements: ['aside'], componentIds: [] },
  main: { elements: ['main'], componentIds: ['layoutSlot'] },
  footer: { elements: ['footer'], componentIds: [] },
} as const satisfies Record<string, { elements: readonly string[]; componentIds: readonly string[] }>

export type AiLayoutRegion = keyof typeof AI_LAYOUT_REGIONS

export const AI_LAYOUT_REGION_NAMES = Object.keys(AI_LAYOUT_REGIONS) as AiLayoutRegion[]

/** The words a plan may name each region by, beyond the region's own name. */
const LAYOUT_REGION_ALIASES: Readonly<Record<string, AiLayoutRegion>> = {
  'app bar': 'header',
  masthead: 'header',
  'top bar': 'header',
  navigation: 'nav',
  'nav bar': 'nav',
  menu: 'nav',
  aside: 'sidebar',
  'side bar': 'sidebar',
  'side nav': 'sidebar',
  drawer: 'sidebar',
  rail: 'sidebar',
  slot: 'main',
  'layout slot': 'main',
  content: 'main',
}

/**
 * The region a plan's word names, or `null` for a word the vocabulary does
 * not hold.
 *
 * Read the way a recorded plan writes one. A planner names a region as
 * `header`, as `layoutSlot:slot` or as `footer:region (firm name, address)`,
 * so the name is what stands before the first colon, capitals are word
 * breaks, and a trailing "region" or "area" is filler once the whole name has
 * been tried: "Sidebar region", "side-bar" and `sidebar:links` are one thing.
 */
export function aiLayoutRegionOf(word: string): AiLayoutRegion | null {
  const cleaned = word
    .split(':')[0]
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const read = (value: string): AiLayoutRegion | null =>
    (AI_LAYOUT_REGION_NAMES as string[]).includes(value)
      ? (value as AiLayoutRegion)
      : (LAYOUT_REGION_ALIASES[value] ?? null)
  if (!cleaned) return null
  return read(cleaned) ?? read(cleaned.replace(/\s+(?:region|area)$/, ''))
}

/** Every region a built tree carries, by the elements and palette elements it holds. */
export function aiTreeLayoutRegions(tree: AiDoctrineTree): Set<AiLayoutRegion> {
  const found = new Set<AiLayoutRegion>()
  for (const { node } of walkTree(tree)) {
    const element = elementOf(node)
    for (const region of AI_LAYOUT_REGION_NAMES) {
      const where = AI_LAYOUT_REGIONS[region]
      if (
        (element && (where.elements as readonly string[]).includes(element)) ||
        (where.componentIds as readonly string[]).includes(node.componentId)
      ) {
        found.add(region)
      }
    }
  }
  return found
}

/**
 * Rule 2. A page carries no copy of what every page carries: an app bar, or
 * a header, navigation or footer element near the top of the document. The
 * header of an article inside the page is the article's, not the site's.
 */
export function detectLayoutRegions(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
): AiDoctrineViolation[] {
  if (outputKind !== 'page' && outputKind !== 'template') return []
  const found: Array<{ id: string; region: string }> = []
  for (const visit of walkTree(tree)) {
    if (visit.id === tree.rootId) continue
    if (visit.node.componentId === 'muiAppBar') {
      found.push({ id: visit.id, region: 'header' })
      continue
    }
    const element = elementOf(visit.node)
    if (
      REGION_ELEMENTS.has(element) &&
      visit.depth <= 3 &&
      !hasAncestor(tree, visit, (node) => elementOf(node) === 'article')
    ) {
      found.push({ id: visit.id, region: REGION_WORDS[element] })
    }
  }
  if (!found.length) return []
  const regions = unique(found.map((entry) => entry.region)).join(' and ')
  return [
    {
      rule: 2,
      code: 'layout-region-in-screen',
      message: `This page carries its own site ${regions}. Headers, navigation and footers live in the site's layout; put the page in the layout instead of copying them onto it.`,
      nodeIds: found.map((entry) => entry.id),
    },
  ]
}

/**
 * Rule 3. A form on a page is a Form bound by id to a form built on the
 * Forms page — fields, validation, consent and routing kept in one place.
 * Loose fields — a Form Field, or any of MUI's answer elements (an Input,
 * Select, Radio Group, Checkbox or Rating) — an unbound Form, and fields
 * drawn inside a bound Form (which
 * the page never renders: the placed form's own design replaces them) are
 * refused. A form's own design is the one place fields are drawn.
 *
 * On every plan (AGL-3596). A workspace that can save no form once drew an
 * unbound Form holding its fields (AGL-3030): inputs on a page with no saved
 * form behind them, no routing, no consent and nothing in the Forms list —
 * which is what a guided start shipped on its first production run. A page
 * with no saved form to place now places no form, so there is no exception
 * left to read: `reusableComponents` decides repeats only.
 */
export function detectInlineForms(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
): AiDoctrineViolation[] {
  if (outputKind === 'form' || outputKind === 'email') return []
  const loose: string[] = []
  const unbound: string[] = []
  const shadowed: string[] = []
  for (const visit of walkTree(tree)) {
    if (
      isFormInputNode(visit.node as never) &&
      !hasAncestor(tree, visit, (node) => node.componentId === 'form')
    ) {
      loose.push(visit.id)
    }
    if (visit.node.componentId === 'form') {
      const bound = visit.node.props?.['formId']
      if (typeof bound === 'string' && bound) {
        if ((visit.node.nodes ?? []).length) shadowed.push(visit.id)
      } else {
        unbound.push(visit.id)
      }
    }
  }
  const violations: AiDoctrineViolation[] = []
  if (loose.length || unbound.length) {
    violations.push({
      rule: 3,
      code: 'inline-form',
      message:
        'This draws a form inline. Place a saved form from the Forms page by its id, or, where the site has none to place, leave the form off the page.',
      nodeIds: [...unbound, ...loose],
    })
  }
  if (shadowed.length) {
    violations.push({
      rule: 3,
      code: 'fields-inside-bound-form',
      message:
        'This form is placed by its id, so its fields come from the Forms page. Remove the copies of the fields drawn inside it.',
      nodeIds: shadowed,
    })
  }
  return violations
}

const COLOR_SX_KEYS = new Set(['color', 'bgcolor', 'backgroundColor', 'borderColor'])
const COLOR_IN_VALUE_SX_KEYS = new Set([
  'border',
  'borderTop',
  'borderRight',
  'borderBottom',
  'borderLeft',
  'boxShadow',
])
const SPACING_SX_KEYS = new Set([
  'm',
  'mt',
  'mr',
  'mb',
  'ml',
  'mx',
  'my',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'p',
  'pt',
  'pr',
  'pb',
  'pl',
  'px',
  'py',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'gap',
  'rowGap',
  'columnGap',
])
const TYPE_SX_KEYS = new Set(['fontSize', 'lineHeight', 'letterSpacing'])
const COLOR_KEYWORDS = new Set([
  'inherit',
  'transparent',
  'currentcolor',
  'initial',
  'unset',
  'none',
])
const LITERAL_COLOR =
  /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(|\b(?:black|white|red|green|blue|yellow|orange|purple|pink|gray|grey|brown|cyan|magenta|navy|teal|maroon|olive|lime|aqua|silver|gold|indigo|violet|beige|coral|crimson|salmon|tomato|turquoise|khaki|lavender|ivory|azure)\b/i
const LENGTH_WITH_UNIT = /-?\d*\.?\d+\s*(?:px|rem|em|pt|vh|vw|ch)\b/i
const paletteTokens = new Set<string>(AI_SX_TOKENS.palette)

/**
 * A color written as a value — a hex code or a color function — and never a
 * color WORD. Plan prose names things in words: a photographer's "Blue Ridge
 * elopements" or "Black and white portraits" is a place and a style, not a
 * color, and the live 2026-10-16 guided start was refused for it (AGL-3864).
 */
const LITERAL_COLOR_VALUE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/i

/** Whether plan prose writes a color by value: a hex code or a color function. */
function proseHasLiteralColor(value: unknown): boolean {
  return typeof value === 'string' && LITERAL_COLOR_VALUE.test(value)
}

/** Whether a value names a color by value rather than by theme token. */
function hasLiteralColor(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const parts = value
    .trim()
    .split(/\s+/)
    .filter((part) => !paletteTokens.has(part) && !COLOR_KEYWORDS.has(part.toLowerCase()))
  return LITERAL_COLOR.test(parts.join(' '))
}

/** An `sx` value and each of its responsive values. */
function sxValues(value: unknown): unknown[] {
  return isRecord(value) ? Object.values(value) : [value]
}

/**
 * Rule 5. Every color, spacing, radius and type size is a theme token. A
 * color the theme lacks is a theme change for the theme door to draft, not a
 * value written onto one element.
 */
export function detectLiteralStyles(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
): AiDoctrineViolation[] {
  if (outputKind === 'email') return []
  const colors: string[] = []
  const lengths: string[] = []
  for (const { id, node } of walkTree(tree)) {
    for (const [key, raw] of Object.entries(node.sx ?? {})) {
      for (const value of sxValues(raw)) {
        if ((COLOR_SX_KEYS.has(key) || COLOR_IN_VALUE_SX_KEYS.has(key)) && hasLiteralColor(value)) {
          colors.push(id)
        } else if (
          (SPACING_SX_KEYS.has(key) || key === 'borderRadius' || TYPE_SX_KEYS.has(key)) &&
          typeof value === 'string' &&
          LENGTH_WITH_UNIT.test(value)
        ) {
          lengths.push(id)
        } else if (key === 'fontSize' && typeof value === 'number' && value > 0) {
          lengths.push(id)
        }
      }
    }
    const schema = AI_PALETTE[node.componentId]?.propsSchema.properties ?? {}
    for (const [name, value] of Object.entries(node.props ?? {})) {
      if (
        /(?:^|[a-z])(?:color|Color|bgcolor)$/.test(name) &&
        !schema[name]?.enum &&
        hasLiteralColor(value)
      ) {
        colors.push(id)
      }
    }
  }
  const violations: AiDoctrineViolation[] = []
  if (colors.length) {
    violations.push({
      rule: 5,
      code: 'literal-color',
      message:
        "This sets colors by value. Use the theme's color tokens, and propose a theme change for a color the theme does not have.",
      nodeIds: unique(colors),
    })
  }
  if (lengths.length) {
    violations.push({
      rule: 5,
      code: 'literal-length',
      message:
        "This sets spacing, corners or type sizes in fixed units. Use the theme's spacing scale, shape and typography styles.",
      nodeIds: unique(lengths),
    })
  }
  return violations
}

function normalizeHex(value: string): string {
  const hex = value.trim().toLowerCase()
  return /^#[0-9a-f]{3}$/.test(hex)
    ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
    : hex
}

/**
 * Rule 6. An email is painted with the brand: its colors are the site's
 * brand colors and its fonts the brand's. A mail client cannot resolve a
 * theme token, so the brand's own values are what an email may name — and
 * with no brand recorded, the blocks' own defaults.
 */
export function detectOffBrandEmail(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  brand: AiDoctrineTreeContext['brand'],
): AiDoctrineViolation[] {
  if (outputKind !== 'email') return []
  const allowed = new Set(Object.values(brand?.colors ?? {}).map(normalizeHex))
  const fonts = new Set((brand?.fonts ?? []).map((font) => font.toLowerCase()))
  const offBrand: string[] = []
  const values: string[] = []
  for (const { id, node } of walkTree(tree)) {
    const candidates: unknown[] = []
    for (const name of ['color', 'backgroundColor']) candidates.push(node.props?.[name])
    for (const [key, raw] of Object.entries(node.sx ?? {})) {
      if (COLOR_SX_KEYS.has(key)) candidates.push(...sxValues(raw))
      if (key === 'fontFamily') {
        for (const family of sxValues(raw)) {
          if (typeof family === 'string' && !fonts.has(family.trim().toLowerCase())) {
            offBrand.push(id)
            values.push(family.trim())
          }
        }
      }
    }
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue
      if (!allowed.has(normalizeHex(candidate))) {
        offBrand.push(id)
        values.push(candidate.trim())
      }
    }
  }
  if (!offBrand.length) return []
  return [
    {
      rule: 6,
      code: 'off-brand-email',
      message: `This email uses ${unique(values).slice(0, 3).join(', ')}, outside the brand. Use the brand's colors and fonts so every email reads as the same sender.`,
      nodeIds: unique(offBrand),
    },
  ]
}

/** The props an email block is colored by, the ones rule 6 reads. */
const EMAIL_COLOR_PROPS = ['color', 'backgroundColor'] as const

interface Rgb {
  r: number
  g: number
  b: number
}

/**
 * A color as opaque RGB: hex of 3, 4, 6 or 8 digits, or `rgb()`/`rgba()`. A
 * translucent value is laid over white, the page an email is read on. `null`
 * for anything else, a name or a token included.
 */
function emailRgbOf(value: string): (Rgb & { alpha: number }) | null {
  const text = value.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1]
  let r: number
  let g: number
  let b: number
  let alpha = 1
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex
    r = parseInt(full.slice(0, 2), 16)
    g = parseInt(full.slice(2, 4), 16)
    b = parseInt(full.slice(4, 6), 16)
    if (full.length === 8) alpha = parseInt(full.slice(6, 8), 16) / 255
  } else {
    const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(text)
    if (!fn) return null
    r = Number(fn[1])
    g = Number(fn[2])
    b = Number(fn[3])
    if (fn[4] !== undefined) alpha = Number(fn[4])
    if (![r, g, b, alpha].every(Number.isFinite) || r > 255 || g > 255 || b > 255 || alpha > 1) return null
  }
  const over = (channel: number) => Math.round(channel * alpha + 255 * (1 - alpha))
  return { r: over(r), g: over(g), b: over(b), alpha }
}

/** How far apart two colors look: the weighted "redmean" RGB distance. */
function emailColorDistance(a: Rgb, b: Rgb): number {
  const mean = (a.r + b.r) / 2
  const dr = a.r - b.r
  const dg = a.g - b.g
  const db = a.b - b.b
  return Math.sqrt((2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db)
}

/**
 * An email's off-brand colors, settled where each has one reading (AGL-3676).
 * Rule 6 holds an email to the brand's own values, and the guided start's
 * welcome email kept writing tints of them — a pale wash of the primary color
 * behind a section — and stopped on rule 6 after its re-ask. Before the tree
 * is checked, each `color` and `backgroundColor` outside the brand is:
 *
 *  - a palette path the brand lists, such as `primary.main`: its value;
 *  - a color that parses: the NEAREST opaque brand color, so a pale tint
 *    becomes the brand's pale surface and a deep one its deep color;
 *  - with no brand color recorded at all: dropped, leaving the block's own
 *    default, which is what rule 6 asks of an email with no brand.
 *
 * A value that does not parse (a name, a CSS variable) is left for the
 * re-ask, and so is the whole tree when a snapped color would leave words
 * below 3:1 against what they sit on. Nothing is relaxed: the settled tree
 * is the one rule 6 checks.
 * Reads and returns the tree as the model wrote it.
 */
export function aiSettleOffBrandEmailColors(
  input: unknown,
  brand: AiDoctrineTreeContext['brand'],
): unknown {
  if (!isRecord(input) || !isRecord(input['nodes'])) return input
  const entries = Object.entries(brand?.colors ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
  )
  const allowed = new Set(entries.map(([, value]) => normalizeHex(value)))
  const byPath = new Map(entries.map(([path, value]) => [path.toLowerCase(), value.trim()]))
  const targets = entries.flatMap(([, value]) => {
    const rgb = emailRgbOf(value)
    return rgb && rgb.alpha === 1 ? [{ value: value.trim(), rgb }] : []
  })
  const settle = (value: string): string | null | undefined => {
    if (!entries.length) return null
    const named = byPath.get(value.trim().toLowerCase())
    if (named) return named
    const rgb = emailRgbOf(value)
    if (!rgb || !targets.length) return undefined
    let best = targets[0]
    for (const target of targets) {
      if (emailColorDistance(rgb, target.rgb) < emailColorDistance(rgb, best.rgb)) best = target
    }
    return best.value
  }
  let nodes: Record<string, unknown> | null = null
  for (const [id, node] of Object.entries(input['nodes'])) {
    if (!isRecord(node) || !isRecord(node['props'])) continue
    let props: Record<string, unknown> | null = null
    for (const name of EMAIL_COLOR_PROPS) {
      const value = node['props'][name]
      if (typeof value !== 'string' || !value.trim() || allowed.has(normalizeHex(value))) continue
      const settled = settle(value)
      if (settled === undefined) continue
      props ??= { ...node['props'] }
      if (settled === null) delete props[name]
      else props[name] = settled
    }
    if (!props) continue
    nodes ??= { ...input['nodes'] }
    nodes[id] = { ...node, props }
  }
  if (!nodes || !targets.length) return nodes ? { ...input, nodes } : input
  // Two colors snapped onto one brand value can leave words the color of what
  // they sit on — a pale green heading on a cream band both become the cream.
  // A settle that leaves any color it touched unreadable is not one reading,
  // so the tree goes back as written and rule 6 asks the model.
  return emailSettleKeepsContrast(input['nodes'], nodes) ? { ...input, nodes } : input
}

/** The least contrast words keep on what they sit on once settled: WCAG's large-text floor. */
const EMAIL_SETTLED_MIN_CONTRAST = 3

function emailLuminance({ r, g, b }: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function emailContrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [emailLuminance(a), emailLuminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/**
 * Whether every block whose words or ground the settle changed can still be
 * read: its `color` against its own `backgroundColor` (a button's fill), else
 * the nearest enclosing one, else the white an email is read on. A button
 * with no fill of its own is left out: its fill is the block's default.
 */
function emailSettleKeepsContrast(
  written: Record<string, unknown>,
  settled: Record<string, unknown>,
): boolean {
  const parentOf = new Map<string, string>()
  for (const [id, node] of Object.entries(settled)) {
    if (!isRecord(node) || !Array.isArray(node['nodes'])) continue
    for (const child of node['nodes']) if (typeof child === 'string') parentOf.set(child, id)
  }
  const propOf = (nodes: Record<string, unknown>, id: string, name: string): unknown => {
    const node = nodes[id]
    return isRecord(node) && isRecord(node['props']) ? node['props'][name] : undefined
  }
  /** The id whose background a node's words sit on, or `null` for the email's white. */
  const groundOf = (id: string): string | null | undefined => {
    if (typeof propOf(settled, id, 'backgroundColor') === 'string') return id
    const node = settled[id]
    if (isRecord(node) && node['componentId'] === 'emailButton') return undefined
    const seen = new Set<string>([id])
    for (let at = parentOf.get(id); at && !seen.has(at); at = parentOf.get(at)) {
      seen.add(at)
      if (typeof propOf(settled, at, 'backgroundColor') === 'string') return at
    }
    return null
  }
  const WHITE: Rgb = { r: 255, g: 255, b: 255 }
  for (const id of Object.keys(settled)) {
    const color = propOf(settled, id, 'color')
    if (typeof color !== 'string') continue
    const ground = groundOf(id)
    if (ground === undefined) continue
    const touched =
      color !== propOf(written, id, 'color') ||
      (ground !== null &&
        propOf(settled, ground, 'backgroundColor') !== propOf(written, ground, 'backgroundColor'))
    if (!touched) continue
    const text = emailRgbOf(color)
    const background = ground === null ? WHITE : emailRgbOf(String(propOf(settled, ground, 'backgroundColor')))
    if (!text || !background) continue
    if (emailContrast(text, background) < EMAIL_SETTLED_MIN_CONTRAST) return false
  }
  return true
}

/**
 * Rule 8 (tree). A long list typed out item by item is data: bound to a
 * dataset or a content collection it stays current; typed, it is a copy that
 * goes stale. Instances of one component filled in side by side are the same
 * list in a component's clothes, and are counted the same way.
 *
 * A list is counted within the Section it sits in, the unit a plan counts a
 * section's items in (AGL-3061): a page's four practice areas and its four
 * steps are two short lists that happen to share a card, not one long one,
 * and a plan that kept them must not build a page this refuses. The same
 * list split across a section's columns is still one list. A tree with no
 * Section is one group.
 */
export function detectTypedData(tree: AiDoctrineTree): AiDoctrineViolation[] {
  const index = indexShapes(tree)
  const sectionOf = (visit: Visit): string =>
    [...visit.ancestors].reverse().find((id) => tree.nodes[id]?.componentId === 'section') ?? tree.rootId
  const violations: AiDoctrineViolation[] = repeatedShapes(
    tree,
    index,
    AI_REPEAT_MIN_NODES - 1,
    AI_TYPED_LIST_MIN_ITEMS,
    sectionOf,
  ).map(({ ids }) => ({
    rule: 8,
    code: 'typed-list',
    message: `${ids.length} ${displayName(tree.nodes[ids[0]].componentId)} items are typed out by hand. Bind the list to a dataset or content collection, or propose a dataset for data the site does not have yet.`,
    nodeIds: ids,
  }))
  for (const visit of index.visits) {
    if (repeatedByData(tree, visit) || visit.node.componentId === 'collectionEntries') continue
    const byComponent = new Map<string, string[]>()
    for (const childId of visit.node.nodes ?? []) {
      const child = tree.nodes[childId]
      const ref = child?.props?.[AI_INSTANCE_REF_PROP]
      if (child?.componentId !== REUSABLE_INSTANCE_COMPONENT_ID || typeof ref !== 'string') continue
      byComponent.set(ref, [...(byComponent.get(ref) ?? []), childId])
    }
    for (const ids of byComponent.values()) {
      if (ids.length < AI_TYPED_LIST_MIN_ITEMS) continue
      violations.push({
        rule: 8,
        code: 'typed-instances',
        message: `${ids.length} copies of one component are filled in by hand. Bind them to a dataset or content collection, or propose a dataset for data the site does not have yet.`,
        nodeIds: ids,
      })
    }
  }
  return violations
}

/**
 * An instance that fills none of the props its component declares (AGL-3024).
 *
 * Rule 1 says an instance is `"reusableInstance"` whose `refId` names the
 * component and whose `propValues` FILL its props, and until now nothing read
 * the second half back. A placed instance with no `propValues` is not empty on
 * the page: it renders the component's own `defaultValue` for every prop, so
 * three of them render three identical cards of placeholder text.
 *
 * MEASURED 2026-09-21 on `attorney-profile-template-v2` (`sak5ei_9Wv`), whose
 * three instances of `practice-area-card` each carried `{"refId": …}` and
 * nothing else. It was recorded as the component shipping placeholder content;
 * the component is correct and declares `title`, `description` and `icon` with
 * labels and descriptions. The template placed it three times and filled
 * nothing, so every attorney's page showed the same `[Practice area name]`.
 *
 * Only an instance filling NOTHING is refused. A component may declare a prop
 * whose default is right for most placements, and a partly filled instance is
 * a judgment the doctrine does not have the information to second-guess.
 */
export function detectUnfilledInstances(
  tree: AiDoctrineTree,
  context: Pick<AiDoctrineTreeContext, 'componentProps'>,
): AiDoctrineViolation[] {
  const declared = context.componentProps ?? {}
  const unfilled: string[] = []
  for (const [id, node] of Object.entries(tree.nodes)) {
    if (node?.componentId !== REUSABLE_INSTANCE_COMPONENT_ID) continue
    const ref = node.props?.[AI_INSTANCE_REF_PROP]
    if (typeof ref !== 'string') continue
    const props = declared[ref]
    if (!props || !Object.keys(props).length) continue
    const values = node.props?.['propValues']
    const filled =
      typeof values === 'object' && values !== null && !Array.isArray(values)
        ? Object.keys(values as Record<string, unknown>).filter((name) => name in props)
        : []
    if (!filled.length) unfilled.push(id)
  }
  if (!unfilled.length) return []
  const first = tree.nodes[unfilled[0]]
  const ref = first?.props?.[AI_INSTANCE_REF_PROP] as string
  const names = Object.keys(declared[ref] ?? {})
  const one = unfilled.length === 1
  return [
    {
      rule: 1,
      code: 'instance-props-unfilled',
      message: `${
        one ? 'An instance places' : `${unfilled.length} instances place`
      } a component and fill none of its props, so ${
        one ? 'it shows' : 'they all show'
      } the placeholder text the component falls back to. Fill "propValues" with what ${
        one ? 'this one' : 'each one'
      } should say: ${names.join(', ')}.`,
      nodeIds: unfilled,
    },
  ]
}

/** The media-role props of a node, with the declared image props of an instance. */
function mediaValues(
  node: AiDoctrineNode,
  context: AiNodeTreeContext,
): Array<{ name: string; value: string }> {
  const out: Array<{ name: string; value: string }> = []
  const roles = AI_PALETTE[node.componentId]?.propRoles ?? {}
  for (const [name, value] of Object.entries(node.props ?? {})) {
    if (roles[name] === 'media' && typeof value === 'string' && value.trim()) {
      out.push({ name, value: value.trim() })
    }
  }
  const refId = node.props?.[AI_INSTANCE_REF_PROP]
  const values = node.props?.[REUSABLE_INSTANCE_PROP_VALUES_KEY]
  if (typeof refId === 'string' && isRecord(values)) {
    const declared = context.componentProps?.[refId] ?? {}
    for (const [name, value] of Object.entries(values)) {
      if (declared[name] === 'image' && typeof value === 'string' && value.trim()) {
        out.push({ name: `${REUSABLE_INSTANCE_PROP_VALUES_KEY}.${name}`, value: value.trim() })
      }
    }
  }
  return out
}

/**
 * Rule 9. Images are placed from the media library — an asset, or an empty
 * slot for the author to fill — never hot-linked from another site, and
 * every picture carries alt text (or says it is decorative).
 *
 * A Video element's film is no picture (AGL-4140): a video host's link it
 * plays in that host's own player, framed from the host and never fetched as
 * a file, and, on a page brought in from its owner's site (`ownWords`), the
 * film where the old page played it. Its poster is a picture, and held to
 * the rule.
 */
export function detectImageSources(
  tree: AiDoctrineTree,
  context: AiNodeTreeContext & Pick<AiDoctrineTreeContext, 'ownWords'> = {},
): AiDoctrineViolation[] {
  const hotlinked: string[] = []
  const missingAlt: string[] = []
  const film = (node: AiDoctrineNode, name: string, value: string) =>
    node.componentId === 'video' && name === 'src' && (context.ownWords === true || !!videoEmbedOf(value))
  for (const { id, node } of walkTree(tree)) {
    if (mediaValues(node, context).some(({ name, value }) => /^https?:\/\//i.test(value) && !film(node, name, value))) {
      hotlinked.push(id)
    }
    if (node.componentId === 'image' || node.componentId === 'emailImage') {
      const alt = node.props?.['alt']
      const decorative = node.props?.['decorative'] === true
      if (!decorative && (typeof alt !== 'string' || !alt.trim())) missingAlt.push(id)
    }
  }
  const violations: AiDoctrineViolation[] = []
  if (hotlinked.length) {
    violations.push({
      rule: 9,
      code: 'hotlinked-image',
      message:
        'This loads images from another website. Place images from the media library, or leave the slot empty for an upload.',
      nodeIds: hotlinked,
    })
  }
  if (missingAlt.length) {
    violations.push({
      rule: 9,
      code: 'missing-alt',
      message:
        'An image has no alt text. Describe what each picture shows, or mark a purely decorative one as decorative.',
      nodeIds: missingAlt,
    })
  }
  return violations
}

/**
 * A heading's level: the element it renders as, else the variant's own.
 * Exported for a door's own checks, which read an outline the way rule 11
 * reads a page's.
 */
export function aiHeadingLevel(node: AiDoctrineNode): number | null {
  if (node.componentId !== 'muiTypography') return null
  const element =
    typeof node.props?.['component'] === 'string' ? String(node.props['component']) : ''
  const match = /^h([1-6])$/.exec(element || String(node.props?.['variant'] ?? ''))
  return match ? Number(match[1]) : null
}

/**
 * Rule 11. One `main` landmark per document, and a heading outline that
 * starts at one `h1` and never skips a level. The platform places the one
 * landmark on the layout's slot, or on a page's root when it has no layout
 * (`stampDocumentLandmark`); a tree that declares two leaves it to pick the
 * wrong one. A component, a form or an email is placed inside pages, so it
 * carries no landmark of its own, and a layout carries no `h1`: every page
 * placed in it brings its own.
 */
export function detectDocumentStructure(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
): AiDoctrineViolation[] {
  const visits = walkTree(tree)
  const mains = visits.filter((visit) => elementOf(visit.node) === 'main').map((visit) => visit.id)
  const violations: AiDoctrineViolation[] = []
  if (outputKind === 'component' || outputKind === 'email' || outputKind === 'form') {
    if (mains.length) {
      violations.push({
        rule: 11,
        code: 'landmark-in-fragment',
        message: `A ${outputKind} is placed inside pages, so it cannot carry the main landmark. Leave the element unset.`,
        nodeIds: mains,
      })
    }
  } else if (mains.length > 1) {
    violations.push({
      rule: 11,
      code: 'multiple-main',
      message: 'This declares more than one main landmark. A page has exactly one.',
      nodeIds: mains,
    })
  }
  if (outputKind === 'layout') {
    const slots = visits.filter((visit) => visit.node.componentId === 'layoutSlot')
    const rootElement = elementOf(tree.nodes[tree.rootId])
    const slotElement = slots[0] ? elementOf(slots[0].node) : ''
    // The landmark goes on the slot, else on the root — unless an author
    // chose another element for each.
    const chosenAway =
      rootElement !== '' &&
      rootElement !== 'main' &&
      (!slots.length || (slotElement !== '' && slotElement !== 'main'))
    if (slots.length !== 1 || chosenAway) {
      violations.push({
        rule: 11,
        code: 'layout-slot',
        message:
          'A layout has exactly one Layout Slot, where each page renders, and the slot is the main landmark.',
        nodeIds: slots.map((slot) => slot.id),
      })
    }
  }
  if (outputKind === 'email' || outputKind === 'form') return violations

  const headings = visits
    .map((visit) => ({ id: visit.id, level: aiHeadingLevel(visit.node) }))
    .filter((entry): entry is { id: string; level: number } => entry.level !== null)
  const h1s = headings.filter((heading) => heading.level === 1).map((heading) => heading.id)
  const page = outputKind === 'page' || outputKind === 'template'
  if (page && h1s.length !== 1) {
    violations.push({
      rule: 11,
      code: h1s.length ? 'multiple-h1' : 'missing-h1',
      message: h1s.length
        ? `This page has ${h1s.length} top-level headings. A page has one h1; make the others h2.`
        : "This page has no top-level heading. Give the page's title one h1.",
      nodeIds: h1s,
    })
  } else if (!page && h1s.length > (outputKind === 'layout' ? 0 : 1)) {
    violations.push({
      rule: 11,
      code: 'multiple-h1',
      message:
        outputKind === 'layout'
          ? 'A layout wraps pages that bring their own h1, so it carries none.'
          : 'A component carries at most one h1.',
      nodeIds: h1s,
    })
  }
  const skipped: string[] = []
  let previous = page ? 0 : (headings[0]?.level ?? 1) - 1
  for (const heading of headings) {
    if (heading.level > previous + 1) skipped.push(heading.id)
    previous = heading.level
  }
  if (skipped.length) {
    violations.push({
      rule: 11,
      code: 'skipped-heading',
      message:
        'The heading outline skips a level. Step down one level at a time — an h2 before any h3.',
      nodeIds: skipped,
    })
  }
  return violations
}

const WIDTH_SX_KEYS = new Set(['width', 'minWidth', 'maxWidth'])

/**
 * Rule 12. Widths follow the theme's breakpoints and the palette's
 * responsive props — a Container's max width, a Grid's span — never a fixed
 * pixel or viewport width that holds at one screen size. An email's column
 * is fixed by the medium, and is exempt.
 */
export function detectAdHocWidths(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
): AiDoctrineViolation[] {
  if (outputKind === 'email') return []
  const fixed: string[] = []
  for (const { id, node } of walkTree(tree)) {
    for (const [key, raw] of Object.entries(node.sx ?? {})) {
      if (!WIDTH_SX_KEYS.has(key)) continue
      for (const value of sxValues(raw)) {
        // MUI reads a number up to 1 as a fraction of the parent.
        if (
          (typeof value === 'number' && value > 1) ||
          (typeof value === 'string' && LENGTH_WITH_UNIT.test(value))
        ) {
          fixed.push(id)
        }
      }
    }
  }
  return fixed.length
    ? [
        {
          rule: 12,
          code: 'fixed-width',
          message:
            "This sets fixed widths. Size elements with the theme's breakpoints — a Container's max width, a Grid span, or a percentage.",
          nodeIds: unique(fixed),
        },
      ]
    : []
}

const GRID = 'muiGrid'
/** A Grid's props that only a container reads; on an item they do nothing. */
const GRID_CONTAINER_PROPS = ['direction', 'wrap', 'spacing', 'rowSpacing', 'columnSpacing', 'columns']
/** A container's props that set what it holds side by side, which a group that only stacks never needs. */
const GRID_ROW_PROPS = ['wrap', 'columns', 'columnSpacing']
/** The directions the palette keeps for a Grid, which lays out rows. */
const GRID_ROW_DIRECTIONS = ['row', 'row-reverse']
/** A direction a Stack has and a Grid does not; the palette validator drops it from a Grid. */
const GRID_COLUMN_DIRECTION = /^column(?:-reverse)?$/i
/** The elements an answer wraps a container's items in, where they belong in the container itself. */
const GRID_ITEM_WRAPPERS = new Set(['muiBox', 'muiStack'])
/** `sx` keys that space a container's columns outside the widths its items are sized by. */
const GRID_GAP_SX_KEYS = ['gap', 'columnGap']
/** The columns a container divides a row into when it names none. */
const GRID_DEFAULT_COLUMNS = 12
/** The most characters of a written value a re-ask quotes back. */
const GRID_QUOTED_MAX_CHARS = 24

/** A value as the model wrote it, as a re-ask quotes it: text in quotes, anything else as JSON, cut short. */
function writtenValueText(value: unknown): string {
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
  const cut = text.length > GRID_QUOTED_MAX_CHARS ? `${text.slice(0, GRID_QUOTED_MAX_CHARS)}…` : text
  return typeof value === 'string' ? `the text "${cut}"` : cut
}

/** A Grid's columns: its own `columns` when it names a count, else the renderer's twelve. */
function gridColumns(node: AiDoctrineNode): number {
  const columns = Number(node.props?.['columns'])
  return Number.isInteger(columns) && columns > 0 ? columns : GRID_DEFAULT_COLUMNS
}

/**
 * Whether a Grid item's size is one the renderer reads, full width on a phone,
 * and whether it steps down to a column at a larger width. The size is the
 * stored string the besigner's breakpoint row writes and the Grid renderer
 * parses (`parseBreakpointSpan`): a bare span at every width, or pairs such as
 * `xs:12 md:4`.
 */
function gridItemSpan(size: unknown, columns: number): { phoneFull: boolean; steps: boolean } {
  if (typeof size !== 'string' && typeof size !== 'number') return { phoneFull: false, steps: false }
  const span = parseBreakpointSpan(size)
  if (span.raw !== undefined) return { phoneFull: false, steps: false }
  if (span.base !== undefined) return { phoneFull: span.base === columns, steps: false }
  const values = span.values ?? {}
  return {
    phoneFull: values.xs === columns,
    steps: Object.entries(values).some(([breakpoint, value]) => breakpoint !== 'xs' && value !== columns),
  }
}

/** The size a container's column is asked for: full width on a phone, a row of up to four from md. */
function gridItemSizeFor(items: number, columns: number): string {
  const across = Math.min(Math.max(items, 2), 4)
  const md = Math.max(1, Math.floor(columns / (items > 4 ? 3 : across)))
  const sm = Math.floor(columns / 2)
  return items >= 4 && sm !== md ? `xs:${columns} sm:${sm} md:${md}` : `xs:${columns} md:${md}`
}

/**
 * Rule 12, for a Grid (AGL-3055). The palette's Grid is one element in both
 * roles: a CONTAINER lays its direct Grid children out in columns, and an ITEM
 * takes a size. The sizes are fractions of the container's columns, so an
 * item under a Grid that is not a container is sized against nothing, and a
 * row of them stacks one under another at every width; a size that holds at
 * every width keeps a phone's columns as narrow as a desktop's; and an `sx`
 * gap on a container spaces the columns outside the widths the items were
 * sized by, so the last column wraps onto a row of its own. A live About
 * page's practice areas were the first: a Grid with no container holding three
 * items sized "4", one column at every width.
 *
 * A Grid that is not a container is told what to do by what it was written as
 * (AGL-3078), because one sentence does not mend every shape: a live About
 * page's section was refused twice for rule 12, with a re-ask that only ever
 * said to make the Grid a container of sized columns.
 *
 * - `grid-not-container`: a row that is not a container. A Grid that holds
 *   sized Grid items, sets a prop only a row reads, or holds two or more
 *   elements of one shape side by side. The rule's intent: a row of cards is a
 *   container of sized items.
 * - `grid-as-stack`: any other Grid that is not a container and sets a prop
 *   only a container reads, or holds two or more elements without being an
 *   item: a group that only stacks, such as a heading over its text, or one
 *   written with a column direction, which a Grid does not have. The re-ask
 *   offers a Stack or a Box for the group, or a container of sized items.
 * - `grid-item-outside-container`: a sized Grid item that sits in another
 *   element, such as a Box inside its container. A container sizes only the
 *   items directly in it, so the re-ask asks to move the item there. A Box or a
 *   Stack in a container that holds nothing but sized items is refused through
 *   its items, not as a child of the container that is no item.
 * - `grid-container-text`: a Grid whose `container` was written as a value the
 *   palette validator cannot read as true or false, such as the text "True". The
 *   re-ask names the value as the fault.
 * - `grid-item-size`: a container's child that is not a Grid item sized full
 *   width on a phone, or a container of several whose items never step down
 *   to columns at a larger width.
 * - `grid-gap`: a container spaced by an `sx` gap rather than its spacing.
 *
 * Each re-ask names the Grid or its items by the model's own ids and says what
 * to write, in the size format the renderer reads. `written` is the node as
 * the model wrote it, by an id of `tree`, where that is known: the palette
 * validator reads a `container` it cannot parse, and a column direction, as
 * absent, and only what was written can name them.
 */
export function detectUnresponsiveGrids(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  written: (id: string) => unknown = () => undefined,
): AiDoctrineViolation[] {
  if (outputKind === 'email' || outputKind === 'form') return []
  // Shapes are indexed only once a Grid needs its children compared.
  let shapes: ShapeIndex | null = null
  const shapeOf = (id: string): string | undefined => (shapes ??= indexShapes(tree)).shapeOf.get(id)
  const childrenOf = (id: string): string[] => (tree.nodes[id]?.nodes ?? []).filter((child) => tree.nodes[child])
  const isGrid = (id: string | undefined): boolean => id !== undefined && tree.nodes[id]?.componentId === GRID
  const isContainer = (id: string | undefined): boolean =>
    isGrid(id) && tree.nodes[id as string].props?.['container'] === true
  const isSized = (id: string): boolean => isGrid(id) && tree.nodes[id].props?.['size'] !== undefined
  const writtenProp = (id: string, name: string): unknown => {
    const node = written(id)
    return isRecord(node) && isRecord(node['props']) ? node['props'][name] : undefined
  }
  /** A `container` the model wrote that the palette validator could not read as true or false. */
  const unreadContainer = (id: string): unknown => {
    const value = writtenProp(id, 'container')
    return tree.nodes[id].props?.['container'] === undefined && value !== null ? value : undefined
  }
  /** A Box or a Stack holding nothing but sized Grid items, which belong directly in a container. */
  const wrapsItems = (id: string): boolean => {
    const children = childrenOf(id)
    return GRID_ITEM_WRAPPERS.has(tree.nodes[id].componentId) && children.length > 0 && children.every(isSized)
  }
  /** A direction the model wrote as a column, which the palette validator drops from a Grid. */
  const writtenColumn = (id: string): boolean => {
    const direction = writtenProp(id, 'direction')
    return typeof direction === 'string' && GRID_COLUMN_DIRECTION.test(direction.trim())
  }
  /** A Grid set out as a row: a row direction, a prop only a row reads, or elements of one shape. */
  const setsOutRow = (id: string, children: readonly string[]): boolean =>
    GRID_ROW_DIRECTIONS.includes(String(tree.nodes[id].props?.['direction'])) ||
    GRID_ROW_PROPS.some((name) => tree.nodes[id].props?.[name] !== undefined) ||
    (children.length >= 2 && new Set(children.map(shapeOf)).size === 1)

  const refused = new Set<string>()
  const rows: string[] = []
  const stacks: Array<{ id: string; column: boolean }> = []
  const outside: Array<{ id: string; within: string }> = []
  const texts: Array<{ id: string; value: unknown }> = []
  const unsized: string[] = []
  const suggested: string[] = []
  const gapped: Array<{ id: string; spacing: unknown }> = []
  for (const visit of walkTree(tree)) {
    const { id, node } = visit
    if (node.componentId !== GRID) continue
    const children = childrenOf(id)
    const [parentId, grandparentId] = [...visit.ancestors].reverse()
    const parent = parentId === undefined ? undefined : tree.nodes[parentId]
    const sized = node.props?.['size'] !== undefined
    // An item whose container sits one element above it: a Box or a Stack holding only items.
    const wrappedItem = sized && parentId !== undefined && wrapsItems(parentId) && isContainer(grandparentId)
    if (node.props?.['container'] !== true) {
      const holdsSized = children.some(isSized)
      // An item of a container, or of a Grid refused here for not being the container it is written as.
      const isItem =
        parentId !== undefined &&
        isGrid(parentId) &&
        (isContainer(parentId) ||
          childrenOf(parentId).some(isSized) ||
          (refused.has(parentId) && unreadContainer(parentId) !== undefined))
      const setsContainerProps = GRID_CONTAINER_PROPS.some((name) => node.props?.[name] !== undefined)
      if (!holdsSized && !setsContainerProps && (isItem || children.length < 2) && !wrappedItem) continue
      refused.add(id)
      const text = unreadContainer(id)
      if (text !== undefined) texts.push({ id, value: text })
      else if (holdsSized) rows.push(id)
      else if (sized && parent && parent.componentId !== GRID) outside.push({ id, within: parent.componentId })
      else if (writtenColumn(id)) stacks.push({ id, column: true })
      else if (setsOutRow(id, children)) rows.push(id)
      else stacks.push({ id, column: false })
      continue
    }
    if (wrappedItem && parent) outside.push({ id, within: parent.componentId })
    const columns = gridColumns(node)
    // The items a Box or a Stack holds for it are sized against it, and refused where they sit.
    const items = children.flatMap((child) => (wrapsItems(child) ? childrenOf(child) : [child]))
    let steps = false
    const offending: string[] = []
    for (const child of items) {
      const item = tree.nodes[child]
      const span = item.componentId === GRID ? gridItemSpan(item.props?.['size'], columns) : null
      if (!span?.phoneFull) offending.push(child)
      if (span?.steps) steps = true
    }
    if (offending.length) {
      unsized.push(...offending)
    } else if (items.length >= 2 && !steps) {
      unsized.push(...items)
    }
    if (offending.length || (items.length >= 2 && !steps)) {
      suggested.push(gridItemSizeFor(items.length, columns))
    }
    const sx = node.sx ?? {}
    const gap = GRID_GAP_SX_KEYS.find((key) => sx[key] !== undefined)
    if (gap) gapped.push({ id, spacing: sx[gap] })
  }
  const violations: AiDoctrineViolation[] = []
  if (rows.length) {
    violations.push({
      rule: 12,
      code: 'grid-not-container',
      message:
        'A Grid lays out columns only as a container: this one is not, so what it holds stacks at every width. Set "container": true on it, and put each column in a Grid item sized like "xs:12 md:4".',
      nodeIds: unique(rows),
    })
  }
  if (stacks.length) {
    violations.push({
      rule: 12,
      code: 'grid-as-stack',
      message: `${
        stacks[0].column
          ? 'A Grid lays out rows and has no "column" direction, so this one only stacks what it holds.'
          : 'A Grid that is not a container lays nothing out, so this one only stacks what it holds.'
      } Use a Stack (or a Box) for a group that only stacks, such as a heading over its text, or make it a container of sized items: set "container": true on it, and put each column in a Grid item sized like "xs:12 md:4".`,
      nodeIds: unique(stacks.map((entry) => entry.id)),
    })
  }
  if (outside.length) {
    const within = displayName(outside[0].within)
    violations.push({
      rule: 12,
      code: 'grid-item-outside-container',
      message: `A Grid item is sized only by the Grid container it sits directly in, and this one sits in a ${within}, so its size does nothing and it stacks at every width. Move it directly under its Grid container, or, where it has none, put it and the items beside it in one ("container": true).`,
      nodeIds: unique(outside.map((entry) => entry.id)),
    })
  }
  if (texts.length) {
    const [first] = texts
    violations.push({
      rule: 12,
      code: 'grid-container-text',
      message: `This Grid's "container" is ${writtenValueText(first.value)}, not true, so it is not a container and what it holds stacks at every width. Write "container": true${
        typeof first.value === 'string' ? ', with no quotes around true' : ''
      }.`,
      nodeIds: unique(texts.map((entry) => entry.id)),
    })
  }
  if (unsized.length) {
    violations.push({
      rule: 12,
      code: 'grid-item-size',
      message: `Every child of a Grid container is a Grid item whose size is full width on a phone and steps up to columns at a larger width, written as one string. Size these like "${suggested[0]}", and wrap any other element in such an item.`,
      nodeIds: unique(unsized),
    })
  }
  if (gapped.length) {
    const [first] = gapped
    const spacing = typeof first.spacing === 'number' ? first.spacing : 2
    violations.push({
      rule: 12,
      code: 'grid-gap',
      message: `A Grid container's items are sized by its "spacing", so an sx gap pushes its last column onto a row of its own. Remove the sx gap and set "spacing": ${spacing}.`,
      nodeIds: gapped.map((entry) => entry.id),
    })
  }
  return violations
}

/** The breakpoints a size names, in the order the renderer's string writes them. */
const GRID_SIZE_BREAKPOINTS = ['xs', 'sm', 'md', 'lg', 'xl']

/**
 * A size the model wrote as an object of breakpoints (`{ "xs": 12, "md": 4 }`),
 * which the palette validator drops because a size is stored as one string,
 * written as that string (`xs:12 md:4`). Anything else is not read.
 */
function writtenGridSizeText(size: unknown): string | null {
  if (!isRecord(size)) return null
  const pairs: string[] = []
  for (const [breakpoint, value] of Object.entries(size)) {
    const span = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    if (!GRID_SIZE_BREAKPOINTS.includes(breakpoint) || typeof span !== 'number' || !Number.isInteger(span)) return null
    pairs.push(`${breakpoint}:${span}`)
  }
  pairs.sort((a, b) => GRID_SIZE_BREAKPOINTS.indexOf(a.split(':')[0]) - GRID_SIZE_BREAKPOINTS.indexOf(b.split(':')[0]))
  return pairs.length ? pairs.join(' ') : null
}

/**
 * Rule 12's `grid-item-size`, settled before the check reads it where it has
 * one answer (AGL-3596), as `aiSettlePlanRefs` settles a plan. The re-ask for
 * it states the very size to write, and a production Home page was refused and
 * refunded after its re-ask still left a container's items unsized: the model
 * breaks a different rule each run, and a rule whose answer the validator
 * already knows is applied rather than asked for.
 *
 * For every Grid container, its items are read exactly as
 * `detectUnresponsiveGrids` counts them, a Box or a Stack holding nothing but
 * sized Grid items lending its items to the container:
 *
 * - an item whose size is missing, or is not full width on a phone, takes the
 *   size the model wrote as an object of breakpoints where that one is full
 *   width on a phone, and otherwise the size the re-ask would ask for
 *   (`gridItemSizeFor`);
 * - an element that is no Grid, directly in the container, is wrapped in a new
 *   Grid item of that size, minted the way the palette validator mints ids;
 * - a container of several items none of which steps down to columns at a
 *   larger width takes that size on every item, which is what the re-ask asks;
 * - a `container` written as the text "true" in any case or spacing
 *   (`grid-container-text`) is true, since it can mean nothing else.
 *
 * A size that is already full width on a phone is kept. Nothing else rule 12
 * names is touched: a Grid that is not a container may be meant as a row or as
 * a stack (`grid-not-container`, `grid-as-stack`), and a sized item inside a
 * Box (`grid-item-outside-container`) is moved only by changing the Box.
 *
 * `written` is the node as the model wrote it, by an id of `tree`, as
 * `detectUnresponsiveGrids` reads it, for a tree the palette validator has
 * read; a tree as the model wrote it is read as it stands, which is how the
 * tree check settles a layout, a template or a component (`aiSettleWrittenGridItems`).
 * A tree with nothing to settle comes back
 * as the same object, so settling is idempotent. A node that is changed is
 * copied, never edited in place.
 */
export function aiSettleGridItems<T extends AiDoctrineTree>(
  tree: T,
  options: { written?: (id: string) => unknown; mintId?: () => string } = {},
): T {
  const written = options.written ?? (() => undefined)
  const mintId = options.mintId ?? createIdUrlSafe
  const nodes: Record<string, AiDoctrineNode> = { ...tree.nodes }
  const copied = new Set<string>()
  const edit = (id: string): AiDoctrineNode & Record<string, unknown> => {
    if (!copied.has(id)) {
      const node = nodes[id]
      nodes[id] = { ...node, props: { ...node.props }, ...(node.nodes ? { nodes: [...node.nodes] } : {}) }
      copied.add(id)
    }
    return nodes[id] as AiDoctrineNode & Record<string, unknown>
  }
  const setSize = (id: string, size: string): void => {
    if (nodes[id].props?.['size'] === size) return
    ;(edit(id).props as Record<string, unknown>)['size'] = size
  }
  const writtenProp = (id: string, name: string): unknown => {
    const node = written(id)
    return isRecord(node) && isRecord(node['props']) ? node['props'][name] : undefined
  }
  const childrenOf = (id: string): string[] => (nodes[id]?.nodes ?? []).filter((child) => nodes[child])
  const isSized = (id: string): boolean => nodes[id]?.componentId === GRID && nodes[id].props?.['size'] !== undefined
  const wrapsItems = (id: string): boolean => {
    const children = childrenOf(id)
    return GRID_ITEM_WRAPPERS.has(nodes[id].componentId) && children.length > 0 && children.every(isSized)
  }

  for (const { id } of walkTree(tree)) {
    if (nodes[id].componentId !== GRID) continue
    if (nodes[id].props?.['container'] !== true) {
      // Text the palette validator dropped, or, in a tree as the model wrote it, the prop itself.
      const own = nodes[id].props?.['container']
      const text = own === undefined ? writtenProp(id, 'container') : own
      if (typeof text !== 'string' || text.trim().toLowerCase() !== 'true') continue
      ;(edit(id).props as Record<string, unknown>)['container'] = true
    }
    const container = nodes[id]
    const columns = gridColumns(container)
    const children = childrenOf(id)
    const items = children.flatMap((child) => (wrapsItems(child) ? childrenOf(child) : [child]))
    if (!items.length) continue
    const size = gridItemSizeFor(items.length, columns)
    const settledItems: string[] = []
    for (const item of items) {
      if (nodes[item].componentId !== GRID) {
        // Only a direct child can be no Grid: a wrapper lends only sized Grid items.
        const wrapperId = mintId()
        const host = edit(id)
        host.nodes = (host.nodes ?? []).map((child) => (child === item ? wrapperId : child))
        const shape = container as AiDoctrineNode & Record<string, unknown>
        nodes[wrapperId] = {
          ...('$id' in shape ? { $id: wrapperId } : {}),
          ...('type' in shape ? { type: shape['type'] } : {}),
          componentId: GRID,
          ...('pluginId' in shape ? { pluginId: shape['pluginId'] } : {}),
          ...('parentId' in shape ? { parentId: id } : {}),
          nodes: [item],
          props: { size },
        } as AiDoctrineNode
        copied.add(wrapperId)
        if ('parentId' in (nodes[item] as unknown as Record<string, unknown>)) edit(item)['parentId'] = wrapperId
        settledItems.push(wrapperId)
        continue
      }
      if (!gridItemSpan(nodes[item].props?.['size'], columns).phoneFull) {
        const own = writtenGridSizeText(writtenProp(item, 'size') ?? nodes[item].props?.['size'])
        setSize(item, own !== null && gridItemSpan(own, columns).phoneFull ? own : size)
      }
      settledItems.push(item)
    }
    const steps = settledItems.some((item) => gridItemSpan(nodes[item].props?.['size'], columns).steps)
    if (settledItems.length >= 2 && !steps) for (const item of settledItems) setSize(item, size)
  }
  return copied.size ? ({ ...tree, nodes } as T) : tree
}

/**
 * `aiSettleGridItems` on a tree as the model wrote it, before the palette
 * validator reads it (AGL-3596): the tree check every kind but a page section
 * goes through stores what the validator makes of its answer, so the answer
 * is settled first. Anything that is no flat node map comes back as it was.
 */
export function aiSettleWrittenGridItems(input: unknown): unknown {
  if (!isRecord(input) || typeof input['rootId'] !== 'string' || !isRecord(input['nodes'])) return input
  const nodes = Object.fromEntries(Object.entries(input['nodes']).filter(([, node]) => isRecord(node)))
  const tree = { rootId: input['rootId'], nodes: nodes as unknown as Record<string, AiDoctrineNode> }
  const settled = aiSettleGridItems(tree)
  return settled === tree ? input : { ...input, nodes: { ...input['nodes'], ...settled.nodes } }
}

/** The palette colors a link or a button can take, and a band can be painted in. */
const LINK_COLOR_FAMILIES = new Set(['primary', 'secondary', 'success', 'error', 'info', 'warning'])
/** The elements a page links with; each draws its words in its `color` unless told otherwise. */
const LINK_COMPONENTS = new Set(['muiButton', 'muiScreenLink'])

/** Whether an element is one rule 10 holds to a destination: a Button or a Screen Link. */
export function isAiLinkElement(componentId: unknown): boolean {
  return typeof componentId === 'string' && LINK_COMPONENTS.has(componentId)
}

/** Surfaces that paint their own background, whatever band they sit on. */
const PAPER_COMPONENTS = new Set(['muiCard', 'muiPaper', 'muiAccordion', 'muiDrawer'])
/** A palette color token of a link family: `primary.main`, `secondary.dark`. */
const FAMILY_TOKEN = /^([a-z]+)\.(?:main|dark|light)$/

/** The link family a color value names, if it names one. */
function familyOf(value: unknown): string | null {
  const family = typeof value === 'string' ? FAMILY_TOKEN.exec(value.trim())?.[1] : undefined
  return family && LINK_COLOR_FAMILIES.has(family) ? family : null
}

/**
 * The band a node sits on: the nearest ancestor that paints a background. An
 * `sx` background in a link family's color is a band of that family, and an
 * App Bar is one in its `color`, which is primary when it names none. Any
 * other background, and every paper surface, is not.
 */
function bandOf(tree: AiDoctrineTree, visit: Visit): { family: string; token: string } | null {
  for (const id of [...visit.ancestors].reverse()) {
    const node = tree.nodes[id]
    if (!node) continue
    const background = node.sx?.['bgcolor'] ?? node.sx?.['backgroundColor']
    if (background !== undefined) {
      const token = sxValues(background).find((value) => familyOf(value) !== null)
      return typeof token === 'string' ? { family: familyOf(token) as string, token: token.trim() } : null
    }
    if (node.componentId === 'muiAppBar') {
      const color = typeof node.props?.['color'] === 'string' ? node.props['color'] : 'primary'
      return LINK_COLOR_FAMILIES.has(color) ? { family: color, token: `${color}.main` } : null
    }
    if (PAPER_COMPONENTS.has(node.componentId)) return null
  }
  return null
}

/**
 * The palette family a link or a button draws its words in: its own `sx`
 * color when it sets one, else its `color` (primary when it names none). A
 * link told to inherit takes the band's own, and a contained button draws its
 * label in the family's contrast text on a fill of its own.
 */
function linkWordsFamily(node: AiDoctrineNode): string | null {
  const own = node.sx?.['color']
  if (own !== undefined) {
    return sxValues(own).map(familyOf).find((family) => family !== null) ?? null
  }
  const color = typeof node.props?.['color'] === 'string' ? node.props['color'] : 'primary'
  if (!LINK_COLOR_FAMILIES.has(color)) return null
  const styledAsButton = node.componentId === 'muiButton' || node.props?.['renderAs'] !== 'link'
  return styledAsButton && node.props?.['variant'] === 'contained' ? null : color
}

/**
 * Rule 5, for a link on a colored band (AGL-3056). The doctrine asks for
 * palette tokens, and a band in `primary.main` holding a Screen Link that
 * sets no color is two valid tokens: but the link keeps the theme's primary
 * color, so its words are navy on navy. A live About page's footer was the
 * first, a "Request a Consultation" link on a primary band. A link or a button
 * whose words are drawn in the family of the band it sits on is refused, with
 * a re-ask to inherit the band's contrast text or to set it.
 */
export function detectInvisibleLinks(tree: AiDoctrineTree, outputKind: AiOutputKind): AiDoctrineViolation[] {
  if (outputKind === 'email' || outputKind === 'form') return []
  const hidden: Array<{ id: string; family: string; token: string }> = []
  for (const visit of walkTree(tree)) {
    if (!LINK_COMPONENTS.has(visit.node.componentId)) continue
    const family = linkWordsFamily(visit.node)
    const band = family ? bandOf(tree, visit) : null
    if (band && band.family === family) hidden.push({ id: visit.id, ...band })
  }
  if (!hidden.length) return []
  const [first] = hidden
  return [
    {
      rule: 5,
      code: 'link-color-on-band',
      message: `A link or button on a ${first.token} band draws its words in the theme's ${first.family} color, the band's own, so they cannot be read. Give it "color": "inherit" under a band whose sx color is ${first.family}.contrastText, or set its own sx color to ${first.family}.contrastText.`,
      nodeIds: unique(hidden.map((entry) => entry.id)),
    },
  ]
}

/** The text colors a theme makes for its page background, which a band in a brand color does not share. */
const PAGE_TEXT_COLORS = new Set(['text.primary', 'text.secondary', 'text.disabled'])

/** One element whose words a colored band hides, and what hides them. */
interface AiPageTextOnBand {
  id: string
  family: string
  token: string
  /** `sx`: its own `sx` color is a page text color; `secondary`: a List Item Text's secondary words, which MUI draws muted. */
  part: 'sx' | 'secondary'
}

/**
 * The words on a colored band drawn in a color made for the page background:
 * an element whose `sx` color is a `text.*` token, and a List Item Text's
 * secondary words, which MUI draws in `text.secondary` unless the element's
 * `secondaryColor` is `inherit`. A band is one `bandOf` names in a family's
 * main or dark shade; its light shade sits close to the page, where the
 * page's text colors still read.
 */
function pageTextOnBands(tree: AiDoctrineTree, outputKind: AiOutputKind): AiPageTextOnBand[] {
  if (outputKind === 'email' || outputKind === 'form') return []
  const found: AiPageTextOnBand[] = []
  for (const visit of walkTree(tree)) {
    const { node } = visit
    const ownColor = node.sx?.['color']
    const pageColored =
      ownColor !== undefined &&
      sxValues(ownColor).some((value) => typeof value === 'string' && PAGE_TEXT_COLORS.has(value.trim()))
    const secondary = node.props?.['secondary']
    const mutedSecondary =
      node.componentId === 'muiListItemText' &&
      typeof secondary === 'string' &&
      secondary.trim() !== '' &&
      node.props?.['secondaryColor'] !== 'inherit'
    if (!pageColored && !mutedSecondary) continue
    const band = bandOf(tree, visit)
    if (!band || band.token.endsWith('.light')) continue
    if (pageColored) found.push({ id: visit.id, ...band, part: 'sx' })
    if (mutedSecondary) found.push({ id: visit.id, ...band, part: 'secondary' })
  }
  return found
}

/**
 * Rule 5, for words on a colored band (AGL-3886). A theme's `text.*` colors
 * are made for its page background: on a band in `primary.main` they are two
 * valid tokens that cannot be read. A live gym site's "How your first week
 * works" band, in an olive brand color, drew each step's words under its
 * title in the muted text color, about 1.6:1. Words whose color is a page
 * text color, and a List Item Text's secondary words left muted, on such a
 * band are refused, with a re-ask for the band's contrast text.
 */
export function detectPageTextOnBands(tree: AiDoctrineTree, outputKind: AiOutputKind): AiDoctrineViolation[] {
  const hidden = pageTextOnBands(tree, outputKind)
  if (!hidden.length) return []
  const [first] = hidden
  return [
    {
      rule: 5,
      code: 'page-text-on-band',
      message: `Words on a ${first.token} band are drawn in a text color made for the page's background, so they cannot be read. Set their sx color to ${first.family}.contrastText, and give a List Item Text with secondary words on the band "secondaryColor": "inherit".`,
      nodeIds: unique(hidden.map((entry) => entry.id)),
    },
  ]
}

/** A link's words that say it goes home. */
const HOME_WORDS = /\bhome(?:\s?page)?\b/i

/** A label's words, lowercase, for comparing one label with another. */
const labelWords = (label: string) => label.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')

/** Words that ask a visitor to get in touch, which the site's form answers. */
const GET_IN_TOUCH_WORDS =
  /\b(?:contact|book|booking|call|quote|estimate|appointment|schedule|reserve|reservation|get in touch|request|visit|enquire|inquire|enquiry|inquiry|message|talk|consult|consultation|order|pre-?order|sign up|join|apply|start)\b/i

/**
 * Whether a link's words ask a visitor to get in touch — contact, book, quote,
 * request, order, pre-order, enquire — which the site's form answers
 * (AGL-3729). The layout language sends such a link to the form.
 */
export function aiAsksToGetInTouch(label: string): boolean {
  return GET_IN_TOUCH_WORDS.test(label)
}

/**
 * The links rule 10 refuses as sent home for nothing (`detectUnrelatedScreenLinks`),
 * in document order. A link whose words ask a visitor to get in touch, sent to
 * a home page that places the site's form, does what it says (AGL-3729).
 */
function unrelatedScreenLinks(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: Pick<AiDoctrineTreeContext, 'homeScreenIds' | 'formScreenIds' | 'homeLabels'>,
): Array<{ id: string; label: string }> {
  if (outputKind === 'email' || outputKind === 'form') return []
  const home = new Set(context.homeScreenIds ?? [])
  const forms = new Set(context.formScreenIds ?? [])
  const homeLabels = new Set((context.homeLabels ?? []).map(labelWords).filter(Boolean))
  const sent: Array<{ id: string; label: string }> = []
  for (const visit of walkTree(tree)) {
    const { node } = visit
    if (!LINK_COMPONENTS.has(node.componentId)) continue
    const screenId = node.props?.['screenId']
    const linksHome = (typeof screenId === 'string' && home.has(screenId)) || node.props?.['href'] === '/'
    const label = typeof node.props?.['children'] === 'string' ? node.props['children'].trim() : ''
    if (!linksHome || !label || HOME_WORDS.test(label) || homeLabels.has(labelWords(label))) continue
    // Home holds the site's form, and the words ask for what it does (AGL-3729).
    if (typeof screenId === 'string' && forms.has(screenId) && aiAsksToGetInTouch(label)) continue
    // The header and the navigation link home by name and by the site's own brand.
    const inNavigation = hasAncestor(
      tree,
      visit,
      (ancestor) => ancestor.componentId === 'muiAppBar' || ['header', 'nav'].includes(elementOf(ancestor)),
    )
    if (!inNavigation) sent.push({ id: visit.id, label })
  }
  return sent
}

/**
 * RULE 10'S LINK SENT HOME, REPAIRED IN CODE (AGL-3729).
 *
 * The rule's own advice is "link the page that does, or leave the link out",
 * and both halves are something code can do once it knows where the site's
 * form is. A Free guided start's café (beta.243, 2026-10-12) put its contact
 * and pre-order form on Home; its Menu page's "Request weekend pickup" was
 * sent to Home, and the page was refused on every answer, since the
 * destination was the compiler's, not the model's. So, before the check reads
 * the tree, each link `detectUnrelatedScreenLinks` would refuse is:
 *
 * - repointed to the page that places the site's form, when its words ask a
 *   visitor to get in touch and the site has such a page that is not the page
 *   being checked (`formScreenIds`, `ownScreenIds`). The platform reaches a
 *   section of another page by no anchor (AGL-2867), so the link names the
 *   page; a link to a section of its own page is the Scroll to element
 *   interaction, which this never writes;
 * - otherwise left out: the node and everything under it are taken off the
 *   page, and out of its parent's children.
 *
 * The root is never taken out. A tree with nothing to repair comes back as
 * the same object; a node that is changed is copied, never edited in place.
 */
export function aiSettleUnrelatedScreenLinks<T extends AiDoctrineTree>(
  tree: T,
  outputKind: AiOutputKind,
  context: Pick<AiDoctrineTreeContext, 'homeScreenIds' | 'formScreenIds' | 'homeLabels'> & {
    /** The page being checked, by every id it goes by: a link never goes to itself. */
    ownScreenIds?: readonly string[]
  } = {},
): T {
  const sent = unrelatedScreenLinks(tree, outputKind, context)
  if (!sent.length) return tree
  const own = new Set(context.ownScreenIds ?? [])
  const formScreen = (context.formScreenIds ?? []).find((id) => !own.has(id)) ?? null
  const nodes: Record<string, AiDoctrineNode> = { ...tree.nodes }
  const parents = new Map<string, string>()
  for (const visit of walkTree(tree)) {
    const parent = visit.ancestors[visit.ancestors.length - 1]
    if (parent !== undefined) parents.set(visit.id, parent)
  }
  for (const { id, label } of sent) {
    if (!nodes[id]) continue
    if (formScreen && aiAsksToGetInTouch(label)) {
      const props: Record<string, unknown> = { ...(nodes[id].props ?? {}), screenId: formScreen }
      delete props['href']
      nodes[id] = { ...nodes[id], props }
      continue
    }
    const parent = parents.get(id)
    if (parent === undefined || !nodes[parent]) continue
    nodes[parent] = { ...nodes[parent], nodes: (nodes[parent].nodes ?? []).filter((child) => child !== id) }
    const stack = [id]
    while (stack.length) {
      const next = stack.pop() as string
      stack.push(...(nodes[next]?.nodes ?? []))
      delete nodes[next]
    }
  }
  return { ...tree, nodes } as T
}

/**
 * Rule 10, for a link sent where the site has nothing for it (AGL-3056). A
 * link whose purpose the site has no screen for is left out; it never goes to
 * a screen that does something else. The site inventory cannot say what each
 * screen is for, but it can name the one a model falls back to: a live About
 * page's footer sent "Request a Consultation" to the home screen, because the
 * site had no consultation screen. So a Screen Link or a Button, outside the
 * header and the navigation, that links the home screen with words that do
 * not say home is refused, with a re-ask to link the screen that does what it
 * says, or to leave the link out.
 */
export function detectUnrelatedScreenLinks(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: Pick<AiDoctrineTreeContext, 'homeScreenIds' | 'formScreenIds' | 'homeLabels'> = {},
): AiDoctrineViolation[] {
  const sent = unrelatedScreenLinks(tree, outputKind, context)
  if (!sent.length) return []
  return [
    {
      rule: 10,
      code: 'link-unrelated-screen',
      message: `"${sent[0].label}" links the home page, which does not do what its words say. Link the page that does, or leave the link out when the site has none.`,
      nodeIds: unique(sent.map((entry) => entry.id)),
    },
  ]
}

/** A prop value with something in it: a destination, or words. */
function isFilled(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Whether a stored link presses play on a Video element of its own page
 * (AGL-4140), each target looked up by the id the page stores it under.
 */
function playsFilm(nodeOf: (id: string) => unknown, stored: unknown): boolean {
  return aiStoredPlayTargets(stored).some((target) => {
    const node = nodeOf(target)
    return !!node && typeof node === 'object' && (node as { componentId?: unknown }).componentId === 'video'
  })
}

/**
 * Rule 10, for a link that goes nowhere (AGL-3072). A Button or a Screen Link
 * goes where its `screenId` or its `href` says, and those are the only
 * destinations either element carries: the palette validator keeps a
 * `screenId` the site has, and an `href` that is a path on the site, an
 * `https:` address or a binding the caller admitted. Nothing else can stand
 * in for one. A form is sent by the button the Form draws from its own
 * `submitLabel`, the elements a page places carry no id an anchor could name
 * (AGL-2867), and a generated node sets no interaction. So a link with
 * neither is a dead control: a live About page's hero carried a "Request a
 * Consultation" button with no destination. It is refused, with a re-ask
 * naming its words and what it may link.
 *
 * On a page a plan lays out (`context.pageSections`), a link may also go to a
 * section of the same page (AGL-3097). A live hero's re-ask was answered with
 * "#consultation-form", an anchor to the form the plan places last, and the
 * page stopped at its first section. A link that names a section, by
 * `scrollTo` or by a fragment that section's name's words make up, goes
 * there, and the page step writes the platform's Scroll to element
 * interaction for it. On a page as stored (`context.scrollTargetIds`), a link
 * carrying that interaction to one of its section roots goes there. Two
 * faults get a sentence of their own:
 *
 * - `link-fragment`: an `href` fragment that names no section. The palette
 *   validator drops it, so what the link was written with goes nowhere.
 * - `scroll-target-unknown`: a `scrollTo` naming no section of the page.
 *
 * `written` is the node as the model wrote it and `stored` the node as the
 * check was given it, each by an id of `tree`.
 */
export function detectLinksWithoutDestination(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: Pick<AiDoctrineTreeContext, 'pageSections' | 'scrollTargetIds'> = {},
  written: (id: string) => unknown = () => undefined,
  stored: (id: string) => unknown = () => undefined,
): AiDoctrineViolation[] {
  if (outputKind === 'email' || outputKind === 'form') return []
  const sections = context.pageSections ?? []
  const targets = new Set(context.scrollTargetIds ?? [])
  const dead: Array<{ id: string; label: string; inForm: boolean }> = []
  const fragments: Array<{ id: string; label: string; value: string }> = []
  const unknown: Array<{ id: string; label: string; value: string }> = []
  for (const visit of walkTree(tree)) {
    const { node } = visit
    if (!LINK_COMPONENTS.has(node.componentId)) continue
    if (isFilled(node.props?.['screenId']) || isFilled(node.props?.['href'])) continue
    if (aiStoredScrollTargets(stored(visit.id)).some((target) => targets.has(target))) continue
    // A button that plays a film of its page goes there (AGL-4140).
    if (playsFilm((id) => stored(id) ?? tree.nodes[id], stored(visit.id))) continue
    const label = typeof node.props?.['children'] === 'string' ? node.props['children'].trim() : ''
    const target = aiPageLinkTarget(written(visit.id), sections)
    if (target?.kind === 'section') continue
    if (target?.kind === 'unknown' && target.via === 'href') {
      fragments.push({ id: visit.id, label, value: target.value })
    } else if (target?.kind === 'unknown' && context.pageSections) {
      unknown.push({ id: visit.id, label, value: target.value })
    } else {
      dead.push({ id: visit.id, label, inForm: hasAncestor(tree, visit, (ancestor) => ancestor.componentId === 'form') })
    }
  }
  const wordsOf = (entry: { id: string; label: string }): string =>
    entry.label ? `"${entry.label}"` : `A ${displayName(tree.nodes[entry.id].componentId)}`
  const names = sections.map((name) => `"${name}"`)
  const listed = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names.join('')
  const toSection = `To take a visitor to a section of this page, set "${AI_PAGE_SCROLL_TO_PROP}" to that section's name in the plan: ${listed}.`
  const violations: AiDoctrineViolation[] = []
  if (fragments.length) {
    const [first] = fragments
    violations.push({
      rule: 10,
      code: 'link-fragment',
      message: `${wordsOf(first)} links "${first.value}", an anchor, and no element on a page carries an id an anchor could name, so it goes nowhere. ${
        context.pageSections
          ? `${toSection} Otherwise give it the "screenId" of a page the site has that does what its words say, or take it out.`
          : 'Give it the "screenId" of a page the site has that does what its words say, or an "href" that is a path on this site or an https: address the brief gives, or take it out.'
      }`,
      nodeIds: unique(fragments.map((entry) => entry.id)),
    })
  }
  if (unknown.length) {
    const [first] = unknown
    violations.push({
      rule: 10,
      code: 'scroll-target-unknown',
      message: `${wordsOf(first)} scrolls to "${first.value}", and this page has no section of that name. Set "${AI_PAGE_SCROLL_TO_PROP}" to one of its sections' names in the plan: ${listed}, or take the link out.`,
      nodeIds: unique(unknown.map((entry) => entry.id)),
    })
  }
  if (dead.length) {
    const [first] = dead
    const instead = dead.some((entry) => entry.inForm)
      ? ' A Form draws its own send button from its "submitLabel", so take out a button drawn inside one and set that label instead.'
      : context.pageSections
        ? ` ${toSection} When none of these fits, take it out.`
        : ' When the site has no page for it, take it out: a form on this page is sent by its own button, and no element can be reached by an anchor.'
    violations.push({
      rule: 10,
      code: 'link-without-destination',
      message: `${wordsOf(first)} goes nowhere. Give it the "screenId" of a page the site has that does what its words say, or an "href" that is a path on this site or an https: address the brief gives.${instead}`,
      nodeIds: unique(dead.map((entry) => entry.id)),
    })
  }
  return violations
}

/**
 * What a link's destination is read against when it is settled (AGL-4076):
 * what `detectLinksWithoutDestination` reads it against, and the page being
 * checked by every id it goes by, which a link is never sent to.
 */
export type AiLinkSettleContext = Pick<
  AiDoctrineTreeContext,
  'pageSections' | 'scrollTargetIds' | 'writtenNode' | 'formScreenIds' | 'screenIds'
> & {
  ownScreenIds?: readonly string[]
}

/** The longest send label a Form takes, as its palette entry bounds `submitLabel`. */
const FORM_SUBMIT_LABEL_MAX = 40

/** The frames a link may be the last thing in, taken out with it rather than left empty. */
const LINK_FRAMES = new Set(['muiBox', 'muiStack', 'muiContainer', 'muiGrid', 'section', 'div', 'muiCardActions'])

/**
 * The links `detectLinksWithoutDestination` would refuse as going nowhere
 * (`link-without-destination`) or to an anchor no section has
 * (`link-fragment`), read conservatively: a link whose `screenId` names a page
 * the site has, whose `href` is anything but a fragment, that carries a Scroll
 * to element interaction to a section of its page, or whose `scrollTo` the
 * check reads on its own terms (`scroll-target-unknown`), is not one. A tree
 * as written is read as the check will read it once the palette validator has
 * dropped the fragment.
 */
function linksWithoutDestination(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiLinkSettleContext,
): Array<{ id: string; label: string; form: string | null }> {
  if (outputKind === 'email' || outputKind === 'form') return []
  const sections = context.pageSections ?? []
  const targets = context.scrollTargetIds ? new Set(context.scrollTargetIds) : null
  const known = context.screenIds ? new Set(context.screenIds) : null
  const written = (id: string): unknown => (context.writtenNode ? context.writtenNode(id) : tree.nodes[id])
  const found: Array<{ id: string; label: string; form: string | null }> = []
  for (const visit of walkTree(tree)) {
    const { node } = visit
    if (!LINK_COMPONENTS.has(node.componentId)) continue
    const screenId = node.props?.['screenId']
    if (isFilled(screenId) && (!known || known.has(String(screenId).trim()))) continue
    const href = node.props?.['href']
    if (isFilled(href) && !isAiFragmentHref(href)) continue
    const scrolls = aiStoredScrollTargets(node)
    if (scrolls.length && (!targets || scrolls.some((target) => targets.has(target)))) continue
    if (playsFilm((id) => tree.nodes[id], node)) continue
    const target = aiPageLinkTarget(written(visit.id), sections)
    if (target?.kind === 'section' || (target?.kind === 'unknown' && target.via === 'scrollTo')) continue
    const label = typeof node.props?.['children'] === 'string' ? node.props['children'].trim() : ''
    const form = [...visit.ancestors].reverse().find((id) => tree.nodes[id]?.componentId === 'form') ?? null
    found.push({ id: visit.id, label, form })
  }
  return found
}

/**
 * RULE 10'S LINK THAT GOES NOWHERE, SETTLED IN CODE (AGL-4076).
 *
 * A Button or a Page Link with no destination (`link-without-destination`),
 * or one sent to an anchor no section of its page has (`link-fragment`),
 * stopped 5 of the 12 findings behind the 10/10 to 10/28 doctrine stops: the
 * re-ask is spent, the job stops, and Try again asks the same. Each has one
 * answer the rule itself gives, so it is applied before the check reads the
 * tree, as `aiSettleUnrelatedScreenLinks` settles a link sent home:
 *
 * - a button drawn inside a Form is taken out, since the Form draws its own
 *   send button; its words become the Form's `submitLabel` when the Form has
 *   none of its own;
 * - a link whose words ask a visitor to get in touch is sent to the page that
 *   places the site's form, when the site has one that is not this page;
 * - any other is left out: no page can be chosen for it from its words alone.
 *
 * A frame the link was the last thing in is taken out with it rather than
 * left empty, up to the page's own sections, which always stay. A link to a
 * section of its page, to a page the site has, or to any address is never
 * touched, and nor is one whose `scrollTo` names no section, which the check
 * re-asks as before. The root is never taken out. A tree with nothing to
 * settle comes back as the same object; a node that is changed is copied.
 */
export function aiSettleLinksWithoutDestination<T extends AiDoctrineTree>(
  tree: T,
  outputKind: AiOutputKind,
  context: AiLinkSettleContext = {},
): T {
  if (!tree.nodes[tree.rootId]) return tree
  const found = linksWithoutDestination(tree, outputKind, context)
  if (!found.length) return tree
  const own = new Set(context.ownScreenIds ?? [])
  const formScreen = (context.formScreenIds ?? []).find((id) => !own.has(id)) ?? null
  // A page's sections, and anything a link scrolls to, always stay.
  const kept = new Set([tree.rootId, ...(tree.nodes[tree.rootId].nodes ?? []), ...(context.scrollTargetIds ?? [])])
  const nodes: Record<string, AiDoctrineNode> = { ...tree.nodes }
  const parents = new Map<string, string>()
  for (const visit of walkTree(tree)) {
    const parent = visit.ancestors[visit.ancestors.length - 1]
    if (parent !== undefined) parents.set(visit.id, parent)
  }
  let changed = false
  const takeOut = (id: string): void => {
    let next: string | undefined = id
    while (next !== undefined && nodes[next] && !kept.has(next)) {
      const parent = parents.get(next)
      if (parent === undefined || !nodes[parent]) return
      const children = (nodes[parent].nodes ?? []).filter((child) => child !== next)
      nodes[parent] = { ...nodes[parent], nodes: children }
      changed = true
      const stack = [next]
      while (stack.length) {
        const gone = stack.pop() as string
        stack.push(...(nodes[gone]?.nodes ?? []))
        delete nodes[gone]
      }
      next = !children.some((child) => nodes[child]) && LINK_FRAMES.has(nodes[parent].componentId) ? parent : undefined
    }
  }
  for (const { id, label, form } of found) {
    if (!nodes[id]) continue
    if (form && nodes[form]) {
      if (label && label.length <= FORM_SUBMIT_LABEL_MAX && !isFilled(nodes[form].props?.['submitLabel'])) {
        nodes[form] = { ...nodes[form], props: { ...(nodes[form].props ?? {}), submitLabel: label } }
        changed = true
      }
      takeOut(id)
      continue
    }
    if (formScreen && label && aiAsksToGetInTouch(label)) {
      const props: Record<string, unknown> = { ...(nodes[id].props ?? {}), screenId: formScreen }
      delete props['href']
      nodes[id] = { ...nodes[id], props }
      changed = true
      continue
    }
    takeOut(id)
  }
  return changed ? ({ ...tree, nodes } as T) : tree
}

/** Answer fields that say "publish", wherever the answer put them. */
const PUBLISH_KEYS = /^(?:publish|published|publishNow|publishAt|goLive|isLive|live|makeLive)$/i

/**
 * Rule 13. The AI writes drafts. An answer that asks for anything to be
 * published, or to go live, is refused whatever else it got right; nothing
 * downstream reads such a field, and the refusal is what keeps a future
 * reader from starting to.
 */
export function detectPublishIntent(answer: unknown): AiDoctrineViolation[] {
  const paths: string[] = []
  const visit = (value: unknown, path: string, depth: number) => {
    if (depth > 12 || paths.length >= 5) return
    if (Array.isArray(value)) {
      value.forEach((inner, index) => visit(inner, `${path}[${index}]`, depth + 1))
      return
    }
    if (!isRecord(value)) return
    for (const [key, inner] of Object.entries(value)) {
      const here = path ? `${path}.${key}` : key
      // An element's props and styles are page content, not instructions.
      if (key === 'props' || key === 'sx') continue
      if (
        PUBLISH_KEYS.test(key) &&
        inner !== false &&
        inner !== null &&
        inner !== undefined &&
        inner !== ''
      ) {
        paths.push(here)
      } else if (
        key === 'status' &&
        typeof inner === 'string' &&
        /^(?:published|live|public)$/i.test(inner.trim())
      ) {
        paths.push(here)
      } else {
        visit(inner, here, depth + 1)
      }
    }
  }
  visit(answer, '', 0)
  return paths.length
    ? [
        {
          rule: 13,
          code: 'publish-intent',
          message:
            'The answer asked to publish. Everything the AI builds is a new draft; review it and publish it yourself.',
          paths,
        },
      ]
    : []
}

/** A fact the brief never gave, marked in square brackets: `[Office phone number]`. */
const BRACKETED_FACT = /\[([^[\]{}\n]{1,80})\]/g

/**
 * The facts in square brackets copy holds (rule 14), each once whatever its
 * case, in the order they first appear, as the copy spells them
 * (AGL-3056): what a member fills in before a draft is published.
 */
export function aiBracketedFacts(texts: Iterable<string>): string[] {
  const facts = new Map<string, string>()
  for (const text of texts) {
    for (const match of text.matchAll(BRACKETED_FACT)) {
      const fact = match[1].trim()
      if (fact && !facts.has(fact.toLowerCase())) facts.set(fact.toLowerCase(), `[${fact}]`)
    }
  }
  return [...facts.values()]
}

/**
 * Filler that stands in for copy. A bracketed marker for a fact the brief
 * never gave — `[phone number]` — is deliberately NOT here: it is the honest
 * alternative to inventing the fact, and refusing it would push the re-ask
 * toward a made-up number.
 */
const FILLER_COPY =
  /\blorem\b|\bipsum\b|\bdolor sit\b|\b(?:your|insert|add) (?:text|copy|content|headline|title|description|tagline) here\b|\b(?:placeholder|sample|dummy|filler) (?:text|copy|content)\b|\b(?:text|copy|content) goes here\b/i
const JUDGMENT =
  /\b(?:simply|obviously|no-brainer|cheap|effortless(?:ly)?|dead simple|super easy|just (?:a|one) click)\b/i

export interface AiCopySample {
  /** A node id for a tree, a path for a plan. */
  at: string
  text: string
}

/**
 * Rule 14. Copy in the site's voice: no lorem ipsum or "your text here"
 * filler, and — for copy framed for agencies and enterprises — no words that
 * judge the reader's work as simple or cheap.
 */
export function detectOffVoiceCopy(
  samples: readonly AiCopySample[],
  framing: AiCopyFraming = null,
): AiDoctrineViolation[] {
  const filler = samples.filter((sample) => FILLER_COPY.test(sample.text))
  const judged =
    framing === 'agency' || framing === 'enterprise'
      ? samples.filter((sample) => JUDGMENT.test(sample.text))
      : []
  const at = (list: readonly AiCopySample[]) => {
    const ids = unique(list.map((sample) => sample.at))
    const paths = ids.filter((id) => /[.[\]]/.test(id))
    const nodeIds = ids.filter((id) => !/[.[\]]/.test(id))
    return { ...(nodeIds.length ? { nodeIds } : {}), ...(paths.length ? { paths } : {}) }
  }
  const violations: AiDoctrineViolation[] = []
  if (filler.length) {
    violations.push({
      rule: 14,
      code: 'filler-copy',
      message:
        "This leaves filler copy. Write the real words in the site's voice, from what the brief and the site already say.",
      ...at(filler),
    })
  }
  if (judged.length) {
    violations.push({
      rule: 14,
      code: 'judgment-words',
      message:
        'This copy calls the work simple or cheap, which reads as a judgment to an agency or enterprise audience. Say what it does instead.',
      ...at(judged),
    })
  }
  return violations
}

/** Every piece of copy a tree carries, with the node it sits on. */
export function aiTreeCopy(
  tree: AiDoctrineTree,
  context: AiNodeTreeContext = {},
): AiCopySample[] {
  const samples: AiCopySample[] = []
  for (const { id, node } of walkTree(tree)) {
    const roles = AI_PALETTE[node.componentId]?.propRoles ?? {}
    for (const [name, value] of Object.entries(node.props ?? {})) {
      if (roles[name] === 'text' && typeof value === 'string' && value.trim()) {
        samples.push({ at: id, text: value })
      }
    }
    const refId = node.props?.[AI_INSTANCE_REF_PROP]
    const values = node.props?.[REUSABLE_INSTANCE_PROP_VALUES_KEY]
    if (typeof refId === 'string' && isRecord(values)) {
      const declared = context.componentProps?.[refId] ?? {}
      for (const [name, value] of Object.entries(values)) {
        const type = declared[name] ?? 'text'
        if ((type === 'text' || type === 'richText') && typeof value === 'string') {
          samples.push({ at: id, text: value })
        }
      }
    }
  }
  return samples
}

/**
 * The props a heading, a subhead or a body text shows as a line a reader
 * reads, by element. A button's or a link's label, a form field's label, a
 * run of inline text inside a sentence and every accessible name are not
 * lines, and how they end is not held.
 */
const LINE_PROPS: Readonly<Record<string, readonly string[]>> = {
  muiTypography: ['children'],
  muiListItemText: ['primary', 'secondary'],
  muiCardHeader: ['title', 'subheader'],
  muiAccordionSummary: ['children'],
  emailText: ['children'],
}

/** Text styles that label rather than say: a caption, an overline, a micro label. */
const LABEL_VARIANTS = new Set(['caption', 'overline', 'micro'])

/**
 * Words no finished line ends on: an article, or a conjunction that joins two
 * parts. "a" counts only in lowercase, since "Plan A" ends on a name.
 */
const DANGLING_WORDS = new Set(['an', 'the', 'and', 'or', 'but', 'nor', '&'])

/**
 * Words that open a phrase. A title may end on one it strands, as "What we
 * help with" does, but a line that ends on one right after a comma or a dash
 * opened a phrase it never wrote: "…that matter most, with".
 */
const OPENING_WORDS = new Set([
  'about',
  'across',
  'after',
  'against',
  'along',
  'among',
  'as',
  'at',
  'because',
  'before',
  'between',
  'by',
  'for',
  'from',
  'if',
  'in',
  'into',
  'like',
  'of',
  'on',
  'onto',
  'since',
  'so',
  'than',
  'that',
  'through',
  'to',
  'toward',
  'towards',
  'unless',
  'until',
  'upon',
  'via',
  'when',
  'where',
  'whereas',
  'while',
  'with',
  'within',
  'without',
])

/**
 * The words no finished line ends on in a language other than English, keyed
 * by its primary subtag (AGL-3828): its articles, its joining conjunctions,
 * the prepositions it never leaves at a phrase's end, and the possessives
 * that only ever come before a noun. A word that can close a phrase on its
 * own is left out, though a cut can end on it too: French "un" ("Tout en
 * un"), "son" (sound) and "vers" (verse), Portuguese "um" ("Dois em um") and
 * "pelos" ("Remoção de pelos"), Italian "uno" and "su" ("Torna su"), and
 * German's articles and the prepositions its separable verbs end on ("Rufen
 * Sie uns an"). One-letter words count in lowercase only, as English's "a"
 * does: "Vitamina E" ends on a name. Written precomposed (NFC).
 */
const DANGLING_WORDS_BY_LANGUAGE: Readonly<Record<string, string>> = {
  es: 'a al con de del desde e el en entre hacia hasta la las los mi mis ni o para pero por que sin sino su sus tu tus u un una unas unos y',
  pt: 'a à ao aos as às com da das de do dos e em entre mas na nas nem no nos num numa o os ou para pela pelas por que sem',
  fr: 'à au aux avec chez dans de des du en entre et la le les ma mais mes mon ni nos notre ou par pour que sa sans ses sur ta tes ton vos votre',
  it: 'a ai al alla alle che col con da dai dal dalla degli dei del della delle di e ed fra gli i il in la le lo ma né nei nel nella o per sui sul sulla tra un una',
  de: 'am beim dass des für im ins oder sondern sowie und vom von zum zur',
}

/**
 * The elided words a French or Italian line cannot end on, without their
 * apostrophe: a cut that stops at "de l’" or "dell’" leaves the article
 * waiting for the word it was joined to.
 */
const ELIDED_WORDS_BY_LANGUAGE: Readonly<Record<string, string>> = {
  fr: 'c d j jusqu l lorsqu m n puisqu qu s t',
  it: 'all d dall dell l nell quest sull un',
}

/** A language's dangling words, read once from its table; `null` for English and every language with none. */
interface AiDanglingTable {
  words: ReadonlySet<string>
  elided: ReadonlySet<string>
}
const danglingTables = new Map<string, AiDanglingTable | null>()

function danglingTableFor(language: unknown): AiDanglingTable | null {
  const code = typeof language === 'string' ? (/^([a-z]{2,3})(?:[-_]|$)/i.exec(language.trim())?.[1] ?? '').toLowerCase() : ''
  if (!code || code === 'en') return null
  let table = danglingTables.get(code)
  if (table === undefined) {
    const words = Object.prototype.hasOwnProperty.call(DANGLING_WORDS_BY_LANGUAGE, code) ? DANGLING_WORDS_BY_LANGUAGE[code] : ''
    const elided = Object.prototype.hasOwnProperty.call(ELIDED_WORDS_BY_LANGUAGE, code) ? ELIDED_WORDS_BY_LANGUAGE[code] : ''
    table = words ? { words: new Set(words.split(' ')), elided: new Set(elided.split(' ').filter(Boolean)) } : null
    danglingTables.set(code, table)
  }
  return table
}

/** An elided word at a line's end, apostrophe and all: the "l’" of "Pain de l’". */
const ELIDED_TAIL = /(?<![\p{L}\p{M}\p{N}&'’])(\p{L}[\p{L}\p{M}]*)['’]$/u

/** A line that closes itself: a sentence's end, a closing quote or bracket, or a colon that introduces what follows. */
const CLOSED_LINE = /[.!?…:;"'”’»)\]]$/

/**
 * A line's last word: its letters in any script, with their accents, or a
 * lone ampersand (AGL-3791). A word is letters no letter, digit, ampersand or
 * apostrophe sits right before, so "panadería" is one word and "Suite 4a",
 * "R&D" and "don't" end on none. Read as ASCII letters, the "a" after the
 * "í" of "panadería" was a word of its own, the article "a", and a live
 * Spanish page stored "Galería de la panaderí".
 */
const LAST_WORD = /(?<![\p{L}\p{M}\p{N}&'’])(?:\p{L}[\p{L}\p{M}]*|&)$/u

/**
 * The word a line ends on when that word leaves it unfinished (AGL-3072), or
 * `null`. A line that closes itself, ends on a binding or a bracketed fact the
 * member fills, or ends on any other word, is finished as far as a check can
 * tell. Exported for the specs that hold the closed list.
 *
 * `language` is the site's language code (`es`, `pt-BR`): a line in one with
 * a table above is held to that table's words (AGL-3828), and every other
 * line, an unknown language's included, to English's.
 */
export function aiDanglingWord(line: string, language?: string | null): string | null {
  const text = line.trim()
  if (!text) return null
  const table = danglingTableFor(language)
  if (table) return danglingWordIn(text, table)
  if (CLOSED_LINE.test(text)) return null
  const word = LAST_WORD.exec(text)?.[0]
  if (!word) return null
  const lower = word.toLowerCase()
  if (word === 'a' || DANGLING_WORDS.has(lower)) return word
  // A comma, a semicolon or a dash breaks the line before the word; the hyphen
  // of "Drop-in" or "Add-on" joins one word and breaks nothing.
  const before = text.slice(0, text.length - word.length)
  return OPENING_WORDS.has(lower) && /(?:[,;—–]|\s-)\s*$/.test(before) ? word : null
}

/**
 * The dangling word a line in a language with a table ends on, or `null`.
 * An elided article counts before the apostrophe could close the line. A
 * word joined by a hyphen to the one before it ends a compound, never a
 * phrase: French "Profitez-en" and Portuguese "Siga-nos" are finished.
 */
function danglingWordIn(text: string, table: AiDanglingTable): string | null {
  if (table.elided.size) {
    const elided = ELIDED_TAIL.exec(text)
    if (elided && table.elided.has(elided[1].normalize('NFC').toLowerCase())) return elided[0]
  }
  if (CLOSED_LINE.test(text)) return null
  const word = LAST_WORD.exec(text)?.[0]
  if (!word) return null
  const whole = word.normalize('NFC')
  const lower = whole.toLowerCase()
  if (whole.length === 1 && whole !== lower) return null
  if (/[\p{L}\p{M}\p{N}]-$/u.test(text.slice(0, text.length - word.length))) return null
  return lower === '&' || table.words.has(lower) ? word : null
}

/** Punctuation that joins a phrase to the next one, left at a cut line's end. */
const LISTING_TRAILING_JOINERS = /[\s,;:|/&—–-]+$/

/**
 * A search listing value held to `max` characters, cut at a word. A cut that
 * leaves a joining word or mark at the end ("…Practice Areas and", "…across
 * Springfield,") takes it off too, so a search result never shows a phrase
 * that stops mid-thought (AGL-3813), in the plan's language (AGL-3828): a
 * Spanish title cut to "Pan dulce y" reads "Pan dulce". A value with no space
 * past half of `max` is cut at `max` itself, mid-word.
 *
 * The page step clips what it stores with it; `aiSettlePlanSeo` clips a plan
 * with it only where the cut lands on a whole word (AGL-3837); and an SEO
 * listing or audit batch whose re-ask still ran past a length is fitted with
 * it (`aiFitSeoText`, AGL-4016).
 */
export function aiClipAtWord(value: string, max: number, language?: string | null): string {
  const text = value.trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max + 1)
  const space = cut.lastIndexOf(' ')
  let clipped = (space > max / 2 ? cut.slice(0, space) : text.slice(0, max)).replace(LISTING_TRAILING_JOINERS, '').trim()
  for (let guard = 0; guard < 6; guard += 1) {
    const word = aiDanglingWord(clipped, language)
    if (!word) break
    const shorter = clipped.slice(0, clipped.length - word.length).replace(LISTING_TRAILING_JOINERS, '').trim()
    if (!shorter) break
    clipped = shorter
  }
  return clipped
}

/** The last words of a line, as a re-ask quotes them. */
function lineTail(line: string): string {
  const words = line.trim().split(/\s+/)
  return words.length > 6 ? `…${words.slice(-6).join(' ')}` : words.join(' ')
}

/**
 * Rule 14, for a line cut short (AGL-3072). Copy in the site's voice is
 * finished copy: a heading, a subhead or a body text that ends on an article
 * or a joining conjunction, or on a word that opens a phrase right after a
 * comma, with no closing punctuation, reads as a sentence cut off mid-thought.
 * A live About page's hero subhead ended "…that matter most, with". A closed
 * list of words, on the lines a reader reads, keeps it deterministic: a
 * label, a button, a caption and a bracketed fact are never held to it.
 */
export function detectDanglingWords(tree: AiDoctrineTree): AiDoctrineViolation[] {
  const found: Array<{ id: string; line: string; word: string }> = []
  for (const { id, node } of walkTree(tree)) {
    const props = LINE_PROPS[node.componentId]
    if (!props) continue
    if (node.componentId === 'muiTypography' && LABEL_VARIANTS.has(String(node.props?.['variant'] ?? ''))) continue
    if (node.componentId === 'emailText' && node.props?.['variant'] === 'caption') continue
    for (const name of props) {
      const line = node.props?.[name]
      const word = typeof line === 'string' ? aiDanglingWord(line) : null
      if (word) found.push({ id, line: line as string, word })
    }
  }
  if (!found.length) return []
  const [first] = found
  return [
    {
      rule: 14,
      code: 'dangling-word',
      message: `"${lineTail(first.line)}" has no closing punctuation, and its last word, "${first.word}", leaves the sentence unfinished. Finish the sentence, or end the line before "${first.word}".`,
      nodeIds: unique(found.map((entry) => entry.id)),
    },
  ]
}

/** The labels a button or a link shows, beside the lines: cut, they read as broken too. */
const LABEL_PROPS: Readonly<Record<string, readonly string[]>> = {
  muiButton: ['children'],
  muiScreenLink: ['children'],
  emailButton: ['children'],
}

/** The line the palette validator writes when it cuts a prop at its ceiling. */
const CUT_REPAIR = /^(.+)\.([A-Za-z0-9_]+) was over (\d+) characters; truncated$/

/** The first words of a line, as a re-ask quotes them. */
function lineHead(line: string): string {
  const words = line.trim().split(/\s+/)
  return words.length > 8 ? `${words.slice(0, 8).join(' ')}…` : words.join(' ')
}

/**
 * Rule 14, for a line cut at its ceiling (AGL-3076). The palette validator
 * holds copy to a ceiling for its role and cuts what runs past it, and says so
 * only in its repairs. A cut line is unfinished wherever the cut falls, after
 * a word or inside one, and a heading style's ceiling of
 * `AI_TEXT_LIMITS.headline` characters is one the catalog never shows a model:
 * a live About page's hero subhead, a Typography in the h5 style, was cut at
 * 120 characters to "…that matter most, with". So a heading, a subhead, a body
 * line, or a button's or a link's label the validator cut is refused, with a
 * re-ask naming the ceiling.
 *
 * `repairs` are the palette validator's, naming nodes by the ids of the tree
 * it was given, `written`; `idOf` turns such an id into the id the violation
 * names.
 */
export function detectCutLines(
  repairs: readonly string[],
  written: Readonly<Record<string, unknown>>,
  idOf: (id: string) => string = (id) => id,
): AiDoctrineViolation[] {
  const cut: Array<{ id: string; line: string; limit: number; heading: boolean }> = []
  for (const repair of repairs) {
    const match = CUT_REPAIR.exec(repair)
    if (!match) continue
    const [, nodeId, name, limit] = match
    const node = written[nodeId]
    if (!isRecord(node) || typeof node['componentId'] !== 'string') continue
    const props = isRecord(node['props']) ? node['props'] : {}
    const shown = LINE_PROPS[node['componentId']] ?? LABEL_PROPS[node['componentId']] ?? []
    const line = props[name]
    if (!shown.includes(name) || typeof line !== 'string') continue
    cut.push({
      id: idOf(nodeId),
      line,
      limit: Number(limit),
      heading: node['componentId'] === 'muiTypography' && isHeadlineVariant(props['variant']),
    })
  }
  if (!cut.length) return []
  const [first] = cut
  const message = first.heading
    ? `A line in a heading style holds at most ${first.limit} characters, and "${lineHead(first.line)}" runs past them, so it was cut off where they end. Write it whole within ${first.limit} characters, or give a longer line a subtitle or body style.`
    : `"${lineHead(first.line)}" runs past the ${first.limit} characters its element holds, so it was cut off where they end. Write it whole within ${first.limit} characters.`
  return [{ rule: 14, code: 'copy-cut-at-ceiling', message, nodeIds: unique(cut.map((entry) => entry.id)) }]
}

const PURE_CONTAINERS = new Set(['muiBox', 'muiStack', 'muiContainer', 'muiGrid', 'section'])
const EMBED_COMPONENTS = new Set(['videoEmbed', 'custom-html'])
const DUPLICATE_SX_MIN_KEYS = 2
const DUPLICATE_SX_MIN_NODES = 4

/**
 * Rule 16's repeated style: the elements whose `sx` is one style of at least
 * `DUPLICATE_SX_MIN_KEYS` keys, grouped by that style, each group of at least
 * `DUPLICATE_SX_MIN_NODES` elements, in document order.
 */
function duplicatedSxGroups(tree: AiDoctrineTree): string[][] {
  const seen = new Map<string, string[]>()
  for (const { id, node } of walkTree(tree)) {
    const sx = node.sx ?? {}
    if (Object.keys(sx).length < DUPLICATE_SX_MIN_KEYS) continue
    const key = JSON.stringify(Object.keys(sx).sort().map((name) => [name, sx[name]]))
    seen.set(key, [...(seen.get(key) ?? []), id])
  }
  return [...seen.values()].filter((ids) => ids.length >= DUPLICATE_SX_MIN_NODES)
}

/**
 * Whether a third-party player is one the confirmed plan lists (AGL-3433). A
 * Video embed is admitted where the plan lists a player, playing the video
 * the brief gave or none yet, which the site owner pastes. Raw HTML never is.
 */
function embedVerdict(
  node: AiDoctrineNode,
  planned: readonly Pick<AiBuildPlanEmbed, 'host' | 'url'>[],
): 'planned' | 'unplanned' | 'unplanned-link' {
  if (node.componentId !== 'videoEmbed' || !planned.length) return 'unplanned'
  const url = typeof node.props?.['url'] === 'string' ? node.props['url'].trim() : ''
  if (!url) return 'planned'
  const key = aiEmbedVideoKey(url)
  return key && planned.some((embed) => embed.url && aiEmbedVideoKey(embed.url) === key)
    ? 'planned'
    : 'unplanned-link'
}

/**
 * Containers whose empty state is something they draw themselves, so an empty
 * one is a placement and not a gap (AGL-3716): the Music player, placed with
 * no tracks, asks its owner to add their own; a model never fills it.
 */
const OWNS_ITS_EMPTY_STATE: ReadonlySet<string> = new Set(['musicPlayer'])

/**
 * Rule 16. The flattest tree that renders the design: no container that
 * wraps one other container and adds nothing, no empty containers, no inline
 * style repeated where a token or a component prop would carry it, no font
 * beyond the theme's, images lazy below the first, video by poster rather
 * than autoplay, no third-party player the confirmed plan does not list, and
 * none playing a video the brief did not give.
 */
export function detectHeavyDocument(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiDoctrineTreeContext = {},
): AiDoctrineViolation[] {
  const visits = walkTree(tree)
  const wrappers: string[] = []
  const empty: string[] = []
  const fonts: string[] = []
  const eager: string[] = []
  const video: string[] = []
  const embeds: string[] = []
  const embedLinks: string[] = []
  let images = 0
  for (const { id, node } of visits) {
    const entry = AI_PALETTE[node.componentId]
    const children = (node.nodes ?? []).filter((child) => tree.nodes[child])
    const ownProps = Object.entries(node.props ?? {}).filter(
      ([name, value]) => !(name === 'component' && value === 'div'),
    )
    if (
      id !== tree.rootId &&
      PURE_CONTAINERS.has(node.componentId) &&
      children.length === 1 &&
      PURE_CONTAINERS.has(tree.nodes[children[0]].componentId) &&
      !ownProps.length &&
      !Object.keys(node.sx ?? {}).length
    ) {
      wrappers.push(id)
    }
    const boundForm = node.componentId === 'form' && typeof node.props?.['formId'] === 'string'
    if (entry?.acceptsChildren && !children.length && !boundForm && !OWNS_ITS_EMPTY_STATE.has(node.componentId)) {
      empty.push(id)
    }
    if (outputKind !== 'email' && node.sx?.['fontFamily'] !== undefined) fonts.push(id)
    if (node.componentId === 'image') {
      images += 1
      if (images > 1 && node.props?.['loading'] === 'eager') eager.push(id)
    }
    if (
      node.componentId === 'video' &&
      (node.props?.['autoPlay'] === true ||
        node.props?.['preload'] === 'auto' ||
        (typeof node.props?.['src'] === 'string' &&
          node.props['src'] &&
          !node.props?.['poster'] &&
          // A hosted film whose host's own still is its picture (AGL-4140).
          !(context.hostStills === true && videoEmbedPosterSrc(node.props['src']))))
    ) {
      video.push(id)
    }
    if (EMBED_COMPONENTS.has(node.componentId)) {
      const verdict = embedVerdict(node, context.plannedEmbeds ?? [])
      if (verdict === 'unplanned') embeds.push(id)
      if (verdict === 'unplanned-link') embedLinks.push(id)
    }
  }
  const duplicatedSx = duplicatedSxGroups(tree).flat()
  const violations: AiDoctrineViolation[] = []
  const add = (code: string, ids: string[], message: string) => {
    if (ids.length) violations.push({ rule: 16, code, message, nodeIds: ids })
  }
  add(
    'wrapper-in-wrapper',
    wrappers,
    'A container wraps a single container and adds nothing. Remove the outer one.',
  )
  add('empty-container', empty, 'An element meant to hold content is empty. Remove it, or fill it.')
  add(
    'duplicated-inline-style',
    duplicatedSx,
    'The same inline style repeats across elements. Carry it in a theme token or a component prop, once.',
  )
  add('extra-font', fonts, "This names a font the theme does not load. Use the theme's typography.")
  add(
    'eager-image',
    eager,
    'An image below the first loads eagerly. Leave loading unset so images further down the page load when they are reached.',
  )
  add(
    'autoplay-video',
    video,
    'A video loads its file before anyone plays it. Give it a poster, and let it play on click.',
  )
  add(
    'third-party-embed',
    embeds,
    "This embeds a third-party player, which loads its host's code on every visit, and the confirmed plan lists none here. Remove it; a film from the media library plays in a Video (video).",
  )
  add(
    'embed-link-unplanned',
    embedLinks,
    'This player plays a video the brief did not give. Use the link the plan lists, or leave the link empty for the site owner to paste.',
  )
  return violations
}

/** The items a list or a row of cards repeats, as a re-ask names them. */
const ITEM_NOUNS: Readonly<Record<string, string>> = { muiListItem: 'list item', muiCard: 'card' }

/** Elements that frame or space what they hold and show nothing of their own. */
const FRAME_COMPONENTS = new Set([
  'div',
  'section',
  'muiBox',
  'muiStack',
  'muiContainer',
  'muiGrid',
  'muiPaper',
  'muiCard',
  'muiCardContent',
  'muiCardActions',
  'muiListItem',
  'muiAccordion',
  'muiAccordionDetails',
])

/** Elements that show only their words, by the props that hold them. */
const WORD_PROPS: Readonly<Record<string, readonly string[]>> = {
  ...LINE_PROPS,
  muiList: ['subheader'],
  muiInlineText: ['children'],
  muiButton: ['children'],
  muiScreenLink: ['children'],
}

/** Whether a node shows anything of its own: its words, or whatever an element that is neither a frame nor words draws. */
function showsOwn(node: AiDoctrineNode): boolean {
  const words = WORD_PROPS[node.componentId]
  if (words) return words.some((name) => isFilled(node.props?.[name]))
  return !FRAME_COMPONENTS.has(node.componentId)
}

/**
 * Rule 16, for an item with nothing in it (AGL-3072). A list item or a card
 * that holds elements, none of which shows a word, a picture or anything
 * else, is an empty row or an empty box on the page: a live About page's list
 * of estate planning services ended on a List Item whose List Item Text had
 * no words. An item that holds no element at all is `empty-container`'s, and
 * is not reported twice.
 */
export function detectEmptyItems(tree: AiDoctrineTree): AiDoctrineViolation[] {
  const empty: Array<{ id: string; noun: string }> = []
  for (const { id, node } of walkTree(tree)) {
    const noun = ITEM_NOUNS[node.componentId]
    if (!noun || !(node.nodes ?? []).some((child) => tree.nodes[child])) continue
    if (!walkTree({ rootId: id, nodes: tree.nodes }).some((inner) => showsOwn(inner.node))) {
      empty.push({ id, noun })
    }
  }
  if (!empty.length) return []
  const nouns = unique(empty.map((entry) => entry.noun))
  const message =
    nouns.length > 1
      ? 'A list item and a card hold nothing to read or see. Give each its words, or take it out.'
      : nouns[0] === 'list item'
        ? 'A list item holds no words, so its row shows empty. Write the words of its List Item Text, or take the item out.'
        : 'A card holds nothing to read or see. Give it its words, or take the card out.'
  return [{ rule: 16, code: 'empty-item', message, nodeIds: empty.map((entry) => entry.id) }]
}

// ── Rule 14: placeholders never reach a page (AGL-3827) ───────────────────

/** Text props whose value is markup, where angle brackets are syntax. */
const MARKUP_PROPS = new Set(['html', 'css'])

/** One piece of copy that holds a placeholder: where it sits, its tokens, and whether it holds nothing else. */
interface AiPlaceholderCopy {
  at: string
  tokens: AiPlaceholderToken[]
  only: boolean
}

/** A sample's copy, read for placeholders as its output reads them. */
function placeholderCopyOf(
  at: string,
  text: string,
  options: AiPlaceholderOptions,
): AiPlaceholderCopy | null {
  const tokens = aiPlaceholderTokens(text, options)
  return tokens.length ? { at, tokens, only: aiIsOnlyPlaceholders(text, options) } : null
}

/**
 * Every piece of copy a tree shows that holds a placeholder: each text prop
 * of each node, an Image's alt and a link's words among them, and the copy an
 * instance fills in, as `aiTreeCopy` reads them. An email's own step owns its
 * merge tokens, bare spellings included.
 */
function treePlaceholderCopy(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiNodeTreeContext,
): AiPlaceholderCopy[] {
  const found: AiPlaceholderCopy[] = []
  const mergeTokens = outputKind === 'email'
  for (const { id, node } of walkTree(tree)) {
    const roles = AI_PALETTE[node.componentId]?.propRoles ?? {}
    for (const [name, value] of Object.entries(node.props ?? {})) {
      if (roles[name] !== 'text' || typeof value !== 'string') continue
      const entry = placeholderCopyOf(id, value, { mergeTokens, markup: MARKUP_PROPS.has(name) })
      if (entry) found.push(entry)
    }
    const refId = node.props?.[AI_INSTANCE_REF_PROP]
    const values = node.props?.[REUSABLE_INSTANCE_PROP_VALUES_KEY]
    if (typeof refId === 'string' && isRecord(values)) {
      const declared = context.componentProps?.[refId] ?? {}
      for (const [name, value] of Object.entries(values)) {
        const type = declared[name] ?? 'text'
        if ((type !== 'text' && type !== 'richText') || typeof value !== 'string') continue
        const entry = placeholderCopyOf(id, value, { mergeTokens })
        if (entry) found.push(entry)
      }
    }
  }
  return found
}

/** The violation for copy that holds placeholders, naming nodes by id and plan entries by path. */
function placeholderViolation(found: readonly AiPlaceholderCopy[]): AiDoctrineViolation[] {
  if (!found.length) return []
  const ids = unique(found.map((entry) => entry.at))
  const paths = ids.filter((id) => /[.[\]]/.test(id))
  const nodeIds = ids.filter((id) => !/[.[\]]/.test(id))
  const tokens = unique(found.flatMap((entry) => entry.tokens.map((token) => token.token)))
  const slots = found.some((entry) => entry.tokens.some((token) => token.kind === 'repeat-slot'))
  const listed = tokens.slice(0, 6).map((token) => `"${token}"`)
  return [
    {
      rule: 14,
      code: 'placeholder-token',
      message:
        "This copy shows a template placeholder where its words belong, and a visitor would read it as written. Write the real words in the site's voice, from what the brief and the site already say.",
      detail:
        `Placeholders left in the copy: ${listed.join(', ')}${tokens.length > listed.length ? ` and ${tokens.length - listed.length} more` : ''}.` +
        (slots
          ? ' {{1}}, {{2}} and on are filled only inside an item with "repeat", from one list of values a copy; anywhere else, write the words out.'
          : ''),
      ...(nodeIds.length ? { nodeIds } : {}),
      ...(paths.length ? { paths } : {}),
    },
  ]
}

/**
 * Rule 14, for a placeholder left in copy (AGL-3827): `{{1}}`, `{{name}}`,
 * `[[Customer name]]`, `<Your business name>` (`ai-placeholder-tokens.ts`).
 * A visitor reads it exactly as written. A live About page's two testimonials
 * did, quote and name. A fact the brief never gave, in single square
 * brackets, is the honest marker this rule asks for and is never one
 * (AGL-3056); Lorem ipsum is `filler-copy`'s.
 */
export function detectPlaceholderTokens(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiNodeTreeContext = {},
): AiDoctrineViolation[] {
  return placeholderViolation(treePlaceholderCopy(tree, outputKind, context))
}

/**
 * Rule 14 on the lines a model reworded on a page of its owner's own words
 * (AGL-4152, `AiDoctrineTreeContext.rewritten`): no filler, no placeholder
 * and, for copy framed for agencies and enterprises, no judgment words, in
 * the copy that shows a reworded line. A piece of copy shows one where it is
 * that line, a part of it (a long paragraph split between elements), or holds
 * it whole (lines a build joined). `true` judges every piece of the page's
 * copy.
 */
export function detectRewrittenCopy(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiNodeTreeContext & Pick<AiDoctrineTreeContext, 'framing'>,
  rewritten: true | readonly string[],
): AiDoctrineViolation[] {
  const squash = (text: string) => text.replace(/\s+/g, ' ').trim()
  const lines = rewritten === true ? [] : rewritten.map(squash).filter(Boolean)
  if (rewritten !== true && !lines.length) return []
  const shows = (text: string) => {
    if (rewritten === true) return true
    const piece = squash(text)
    return !!piece && lines.some((line) => line === piece || line.includes(piece) || piece.includes(line))
  }
  const samples = aiTreeCopy(tree, context).filter((sample) => shows(sample.text))
  const nodes = new Set(samples.map((sample) => sample.at))
  return [
    ...detectOffVoiceCopy(samples, context.framing),
    ...placeholderViolation(treePlaceholderCopy(tree, outputKind, context).filter((entry) => nodes.has(entry.at))),
  ]
}

/** Rule 14 on copy that is not a tree, such as a plan's titles and search fields, named by path. */
export function detectPlaceholderCopy(samples: readonly AiCopySample[]): AiDoctrineViolation[] {
  return placeholderViolation(
    samples.flatMap((sample) => {
      const entry = placeholderCopyOf(sample.at, sample.text, {})
      return entry ? [entry] : []
    }),
  )
}

/**
 * An item of a list that shows only placeholders, taken out where its list
 * keeps a real one (AGL-3827). Its copy says nothing a reader could keep, so
 * taking it out loses no word, and the list still shows what it is for. This
 * is the one answer the rule has without a model: anything else is the
 * model's to write, through `placeholder-token`'s re-ask.
 *
 * An ITEM is the nearest node, from the copy up, that sits beside another
 * of its own shape under one parent (`indexShapes`, with the components its
 * instances place): a testimonial instance in a row of them, or the Grid item
 * that holds it. It is taken out only when
 *
 *  - every piece of its copy that holds a placeholder holds nothing else,
 *    such as a quote of `{{1}}` (a quote of `Thanks, {{name}}!` says
 *    something, and is the model's to finish);
 *  - an item of its shape beside it holds no placeholder, so the list keeps
 *    a real item: a list of only placeholders is not trimmed to nothing;
 *  - it is not a section, nor in one above the section it sits in: a page's
 *    sections are its plan's, and a section is never taken out here.
 *
 * Reads and returns the tree; a tree with nothing to settle comes back as the
 * same object, so settling is idempotent, and a parent that is changed is
 * copied, never edited in place.
 */
export function aiSettlePlaceholderItems<T extends AiDoctrineTree>(
  tree: T,
  outputKind: AiOutputKind,
  context: AiNodeTreeContext = {},
): T {
  if (!tree.nodes[tree.rootId]) return tree
  const found = treePlaceholderCopy(tree, outputKind, context)
  if (!found.length) return tree
  // A node holds only placeholders where every piece of its copy that holds one holds nothing else.
  const hollow = new Map<string, boolean>()
  for (const entry of found) hollow.set(entry.at, (hollow.get(entry.at) ?? true) && entry.only)

  const index = indexShapes(tree)
  const parentOf = new Map<string, string>()
  for (const visit of index.visits) {
    if (visit.ancestors.length) parentOf.set(visit.id, visit.ancestors[visit.ancestors.length - 1])
  }
  const subtreeOf = (id: string): string[] => walkTree({ rootId: id, nodes: tree.nodes }).map((visit) => visit.id)
  const signatures = new Map<string, string>()
  const signatureOf = (id: string): string => {
    let signature = signatures.get(id)
    if (signature === undefined) {
      const places = subtreeOf(id)
        .map((node) => tree.nodes[node]?.props?.[AI_INSTANCE_REF_PROP])
        .filter((refId): refId is string => typeof refId === 'string')
      signature = `${index.shapeOf.get(id) ?? ''}|${places.join(',')}`
      signatures.set(id, signature)
    }
    return signature
  }
  const itemOf = (id: string): { id: string; parent: string; alike: string[] } | null => {
    for (let at: string | undefined = id; at && at !== tree.rootId; at = parentOf.get(at)) {
      if (tree.nodes[at]?.componentId === 'section') return null
      const parent = parentOf.get(at)
      if (!parent) return null
      const signature = signatureOf(at)
      const alike = (tree.nodes[parent]?.nodes ?? []).filter(
        (child) => tree.nodes[child] && signatureOf(child) === signature,
      )
      if (alike.length >= 2) return { id: at, parent, alike }
    }
    return null
  }

  const drops = new Map<string, Set<string>>()
  for (const id of hollow.keys()) {
    const item = itemOf(id)
    if (!item) continue
    const inside = subtreeOf(item.id)
    if (!inside.every((node) => hollow.get(node) !== false)) continue
    const kept = item.alike.filter((sibling) => !subtreeOf(sibling).some((node) => hollow.has(node)))
    if (!kept.length) continue
    drops.set(item.parent, (drops.get(item.parent) ?? new Set()).add(item.id))
  }
  if (!drops.size) return tree

  const nodes: Record<string, AiDoctrineNode> = { ...tree.nodes }
  for (const [parent, items] of drops) {
    nodes[parent] = { ...nodes[parent], nodes: (nodes[parent].nodes ?? []).filter((child) => !items.has(child)) }
    for (const item of items) for (const node of subtreeOf(item)) delete nodes[node]
  }
  return { ...tree, nodes } as T
}

// ── Rule 17: the budget, measured ────────────────────────────────────────

export interface AiOutputScore {
  nodes: number
  /** The stored node map, in the save's own bytes. */
  bytes: number
  /** What the placed library images request, from their recorded sizes. */
  imageBytes: number
  /** Placed images the media library could not size: hot-linked, or no facts supplied. */
  imagesUnmeasured: number
  embeds: number
  fontFamilies: number
  /** An email's rendered HTML; `null` for every other output. */
  emailHtmlBytes: number | null
}

const EMAIL_COLUMN_PX = 600
const MEDIA_IMAGE_PROPS: Record<string, readonly string[]> = {
  image: ['src'],
  emailImage: ['src'],
  video: ['poster'],
  collectionEntryAuthor: ['image'],
  contentAuthorProfile: ['image'],
}

/** The variant a slot of this width is served. */
function servedVariantWidth(slotWidth: number | null): number {
  const widest = MEDIA_CDN_VARIANT_WIDTHS[MEDIA_CDN_VARIANT_WIDTHS.length - 1]
  if (!slotWidth) return widest
  return MEDIA_CDN_VARIANT_WIDTHS.find((width) => width >= slotWidth) ?? widest
}

function pixels(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function imageRequests(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiDoctrineTreeContext,
): Array<{ id: string; bytes: number | null }> {
  const requests: Array<{ id: string; bytes: number | null }> = []
  for (const { id, node } of walkTree(tree)) {
    const named = MEDIA_IMAGE_PROPS[node.componentId] ?? []
    const values = mediaValues(node, context).filter(
      ({ name }) =>
        named.includes(name) || name.startsWith(`${REUSABLE_INSTANCE_PROP_VALUES_KEY}.`),
    )
    for (const { value } of values) {
      const ref = parseMediaRef(value)
      const facts = ref ? context.assets?.[ref.mediaId] : undefined
      if (!facts?.sizeBytes) {
        requests.push({ id, bytes: null })
        continue
      }
      const slot = pixels(node.props?.['width'])
      const variant = servedVariantWidth(
        outputKind === 'email' ? Math.min(slot ?? EMAIL_COLUMN_PX, EMAIL_COLUMN_PX) : slot,
      )
      // A variant is the original scaled down, so its bytes scale with its
      // area; a variant wider than the original is the original.
      const ratio = facts.width ? Math.min(1, variant / facts.width) : 1
      requests.push({ id, bytes: Math.round(facts.sizeBytes * ratio * ratio) })
    }
  }
  return requests
}

/** The rule-17 measurements of one validated tree. */
export function scoreAiOutput(
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiDoctrineTreeContext = {},
): AiOutputScore {
  const visits = walkTree(tree)
  const images = imageRequests(tree, outputKind, context)
  const families = new Set<string>()
  for (const { node } of visits) {
    for (const family of sxValues(node.sx?.['fontFamily'])) {
      if (typeof family === 'string' && family.trim()) families.add(family.trim().toLowerCase())
    }
  }
  let emailHtmlBytes: number | null = null
  if (outputKind === 'email') {
    const { html } = renderEmailHtml({
      nodes: tree.nodes as Parameters<typeof renderEmailHtml>[0]['nodes'],
      rootId: tree.rootId,
      sanitize: (value: string) => sanitizeAuthorHtml(value),
    })
    emailHtmlBytes = new TextEncoder().encode(html).length
  }
  return {
    nodes: visits.length,
    bytes: nodeMapBytes(tree.nodes),
    imageBytes: images.reduce((sum, image) => sum + (image.bytes ?? 0), 0),
    imagesUnmeasured: images.filter((image) => image.bytes === null).length,
    embeds: visits.filter(({ node }) => EMBED_COMPONENTS.has(node.componentId)).length,
    fontFamilies: families.size,
    emailHtmlBytes,
  }
}

const METRIC_LABELS: Record<AiBudgetMetric, string> = {
  nodes: 'elements',
  bytes: 'stored size',
  imageBytes: 'image weight',
  embeds: 'third-party embeds',
  fontFamilies: 'extra font families',
  emailHtmlBytes: `rendered size (mail clients clip past ${formatBytes(AI_EMAIL_CLIP_BYTES)})`,
}

function figure(metric: AiBudgetMetric, value: number): string {
  return metric === 'nodes' || metric === 'embeds' || metric === 'fontFamilies'
    ? value.toLocaleString('en-US')
    : formatBytes(value)
}

/** The parts of a tree that weigh most under one metric, heaviest first. */
function heaviest(
  metric: AiBudgetMetric,
  tree: AiDoctrineTree,
  outputKind: AiOutputKind,
  context: AiDoctrineTreeContext,
): string[] {
  switch (metric) {
    case 'bytes':
    case 'emailHtmlBytes':
      return measureNodeMap(tree.nodes).largest.map((entry) => entry.id)
    case 'nodes': {
      const index = indexShapes(tree)
      return index.visits
        .filter((visit) => visit.depth >= 1 && visit.depth <= 2)
        .sort((a, b) => (index.sizeOf.get(b.id) ?? 0) - (index.sizeOf.get(a.id) ?? 0))
        .slice(0, 3)
        .map((visit) => visit.id)
    }
    case 'imageBytes':
      return imageRequests(tree, outputKind, context)
        .filter((image) => image.bytes !== null)
        .sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))
        .slice(0, 3)
        .map((image) => image.id)
    case 'embeds':
      return walkTree(tree)
        .filter(({ node }) => EMBED_COMPONENTS.has(node.componentId))
        .map((visit) => visit.id)
    case 'fontFamilies':
      return walkTree(tree)
        .filter(({ node }) => node.sx?.['fontFamily'] !== undefined)
        .map((visit) => visit.id)
  }
}

const BUDGET_METRICS: readonly AiBudgetMetric[] = [
  'nodes',
  'bytes',
  'imageBytes',
  'embeds',
  'fontFamilies',
  'emailHtmlBytes',
]

/**
 * The budget of a page that is its owner's own words, brought in from their
 * website word for word (AGL-4084): a long policy or a full price table is
 * as long as the owner wrote it, and is never cut to a generated page's
 * budget. Still far under the 900 KB a page's nodes may be saved at
 * (`NODE_MAP_MAX_BYTES`).
 */
export const AI_OWN_WORDS_PAGE_BUDGET = { nodes: 1_500, bytes: 300_000 } as const

/**
 * Rule 17. An output over its kind's budget is refused with the figure, the
 * budget and the heaviest parts named, so the re-ask knows where to cut.
 */
export function detectOverBudget(
  score: AiOutputScore,
  outputKind: AiOutputKind,
  tree: AiDoctrineTree,
  context: AiDoctrineTreeContext = {},
): AiDoctrineViolation[] {
  // A page of its owner's own words weighs what their page does (AGL-4084), within the save ceiling;
  // and so does a header and footer that is their own menu and footer (AGL-4108).
  const budget =
    context.ownWords && (outputKind === 'page' || outputKind === 'template' || outputKind === 'layout')
      ? { ...AI_OUTPUT_BUDGETS[outputKind], ...AI_OWN_WORDS_PAGE_BUDGET }
      : AI_OUTPUT_BUDGETS[outputKind]
  const violations: AiDoctrineViolation[] = []
  for (const metric of BUDGET_METRICS) {
    const value = score[metric]
    const limit = budget[metric]
    if (value === null || limit === undefined || value <= limit) continue
    const offenders = heaviest(metric, tree, outputKind, context)
    const parts = offenders.length ? ` The heaviest parts: ${listNames(offenders, tree)}.` : ''
    violations.push({
      rule: 17,
      code: `over-budget-${metric}`,
      message: `This ${outputKind} measures ${figure(metric, value)} of ${METRIC_LABELS[metric]} against a budget of ${figure(metric, limit)}.${parts}`,
      nodeIds: offenders,
      figure: { metric, value, budget: limit },
    })
  }
  return violations
}

/**
 * What a first visit to a generated output is estimated to transfer.
 *
 * The page half is a MEASUREMENT the platform already holds, not a guess:
 * `ESTIMATED_PAGE_TRANSFER_BYTES` is the first-party weight a published page
 * measured at settle, which `check:page-view-rate` holds against the
 * tenant page budget and the bandwidth meter is priced from. The tenant's
 * real-user vitals (`web-vitals-rum.ts`) report to analytics per visit and
 * are not readable for a draft nobody has visited, so they are not a second
 * source here. On top of that weight go this output's own stored document
 * and the images it places. A component or a layout reports what it adds to
 * a page; an email is not a page load and has none.
 */
export function estimateAiOutputLoad(
  score: AiOutputScore,
  outputKind: AiOutputKind,
): AiLoadEstimate | null {
  if (outputKind === 'email') return null
  const pageBytes =
    outputKind === 'page' || outputKind === 'template' ? ESTIMATED_PAGE_TRANSFER_BYTES : 0
  return {
    pageBytes,
    documentBytes: score.bytes,
    imageBytes: score.imageBytes,
    imagesUnmeasured: score.imagesUnmeasured,
    embeds: score.embeds,
    totalBytes: Math.round(pageBytes + score.bytes + score.imageBytes),
  }
}

/**
 * A NODE MAP THAT DOES NOT AGREE WITH ITSELF (AGL-3143).
 *
 * A flat node map is two halves that have to match: what each node lists
 * under `nodes`, and what the map holds. A model writing one section in one
 * pass gets them out of step in two ways, and neither reaches it as
 * something it can act on.
 *
 * An element written but listed by nobody is dropped on the way in, so the
 * container that should have held it reads as empty and the answer comes
 * back "an element meant to hold content is empty — remove it, or fill it".
 * The content is already written; it is one line away from being placed, and
 * the re-ask does not say so. A live page build was told exactly that of a
 * card grid whose repeated card it had written and not placed; it answered by
 * naming four children and writing one.
 *
 * Which is the other half: a name listed under `nodes` that the map never
 * holds. That one is refused, but by the sanitizer under the palette
 * validator, as `Missing node "card2"` — which the door turns into "the
 * answer could not be used as a section", with no rule, no node and nothing
 * to change. It cost that page its last attempt and the build stopped three
 * sections in, so the page's form — the thing being measured — was never
 * reached at all.
 *
 * Both are read off the tree AS THE MODEL WROTE IT, before the palette
 * validator drops anything, so a re-ask can quote the node at fault.
 */
export function detectDisagreeingNodes(input: unknown): AiDoctrineViolation[] {
  if (!isRecord(input) || typeof input['rootId'] !== 'string' || !isRecord(input['nodes'])) return []
  const rootId = input['rootId']
  const nodes = input['nodes']
  if (!isRecord(nodes[rootId])) return []
  const childrenOf = (id: string): string[] => {
    const node = nodes[id]
    const listed = isRecord(node) ? node['nodes'] : undefined
    return Array.isArray(listed) ? listed.filter((child): child is string => typeof child === 'string') : []
  }
  const reached = new Set<string>([rootId])
  const missing = new Map<string, string[]>()
  const queue = [rootId]
  while (queue.length) {
    const id = queue.shift() as string
    for (const child of childrenOf(id)) {
      if (!isRecord(nodes[child])) {
        missing.set(id, [...(missing.get(id) ?? []), child])
        continue
      }
      if (reached.has(child)) continue
      reached.add(child)
      queue.push(child)
    }
  }
  const orphans = Object.keys(nodes).filter((id) => !reached.has(id) && isRecord(nodes[id]))
  const violations: AiDoctrineViolation[] = []
  if (missing.size) {
    const named = unique([...missing.values()].flat())
    violations.push({
      rule: null,
      code: 'missing-child',
      message:
        'This holds elements that were never written, so the answer could not be read. Write each one, or take its name out of the list of what this holds.',
      detail: `Listed under "nodes" and missing from the answer: ${named.map((id) => `"${id}"`).join(', ')}.`,
      nodeIds: [...missing.keys()],
    })
  }
  if (orphans.length) {
    violations.push({
      rule: 16,
      code: 'orphan-node',
      message:
        'This element was written, but nothing holds it, so none of it reaches the page. List it under the element it belongs in, or take it out.',
      nodeIds: orphans,
    })
  }
  return violations
}

/** The key a repeated item is written under (`AI_REPEAT_KEY` in `ai-repeated-items.ts`, which imports this file). */
const REPEAT_KEY = 'repeat'

/**
 * A node map that does not agree with itself, settled where it has one
 * reading (AGL-3596), before `detectDisagreeingNodes` reads it. A guided
 * start's Home page stopped on each of these after its re-ask, and each is
 * one line the model left out, not a choice it made.
 *
 * - A name listed under `nodes` that the map never holds is taken out of the
 *   list: there is nothing written to place there.
 * - An element written and listed by nobody goes where the model said it
 *   goes, when its own `parentId` names an element the tree reaches that can
 *   hold it. Failing that, a single such element goes in the single element
 *   the tree reaches that can hold elements and holds none, which is the shape
 *   of a row whose item was written beside it. Failing both, it is dropped,
 *   with everything under it: nothing on the page holds it, and none of it
 *   would ever be shown.
 * - A repeated item (`repeat`) is the exception: dropping it would lose every
 *   card it draws, so one that cannot be placed is left for the re-ask.
 *
 * Reads and returns the tree as the model wrote it; an input with nothing to
 * settle comes back as the same object.
 */
export function aiSettleDisagreeingNodes(input: unknown): unknown {
  if (!isRecord(input) || typeof input['rootId'] !== 'string' || !isRecord(input['nodes'])) return input
  const rootId = input['rootId']
  const source = input['nodes']
  if (!isRecord(source[rootId])) return input
  const nodes: Record<string, unknown> = { ...source }
  let changed = false
  const listed = (id: string): unknown[] => {
    const node = nodes[id]
    return isRecord(node) && Array.isArray(node['nodes']) ? node['nodes'] : []
  }
  const setListed = (id: string, children: unknown[]): void => {
    nodes[id] = { ...(nodes[id] as Record<string, unknown>), nodes: children }
    changed = true
  }
  const holds = (id: string): boolean => {
    const node = nodes[id]
    return isRecord(node) && typeof node['componentId'] === 'string' && AI_PALETTE[node['componentId']]?.acceptsChildren === true
  }
  const reach = (): Set<string> => {
    const reached = new Set<string>([rootId])
    const queue = [rootId]
    while (queue.length) {
      for (const child of listed(queue.shift() as string)) {
        if (typeof child !== 'string' || reached.has(child) || !isRecord(nodes[child])) continue
        reached.add(child)
        queue.push(child)
      }
    }
    return reached
  }

  // Names that were never written come out of the lists that name them.
  for (const id of Object.keys(nodes)) {
    const children = listed(id)
    const written = children.filter((child) => typeof child !== 'string' || isRecord(nodes[child]))
    if (written.length !== children.length) setListed(id, written)
  }

  let reached = reach()
  const orphans = Object.keys(nodes).filter((id) => !reached.has(id) && isRecord(nodes[id]))
  if (orphans.length) {
    const inOrphan = new Set(orphans.flatMap((id) => listed(id)))
    const roots = orphans.filter((id) => !inOrphan.has(id))
    const empty = [...reached].filter((id) => id !== rootId && holds(id) && listed(id).length === 0)
    for (const id of roots) {
      const named = (nodes[id] as Record<string, unknown>)['parentId']
      const parent =
        typeof named === 'string' && reached.has(named) && holds(named)
          ? named
          : roots.length === 1 && empty.length === 1
            ? empty[0]
            : null
      if (parent) setListed(parent, [...listed(parent), id])
    }
    reached = reach()
    const unplaced = Object.keys(nodes).filter((id) => !reached.has(id) && isRecord(nodes[id]))
    // A repeated item, and what it holds, is kept for the re-ask to place.
    const kept = new Set<string>()
    const queue = unplaced.filter((id) => (nodes[id] as Record<string, unknown>)[REPEAT_KEY] !== undefined)
    while (queue.length) {
      const id = queue.shift() as string
      if (kept.has(id) || !isRecord(nodes[id])) continue
      kept.add(id)
      for (const child of listed(id)) if (typeof child === 'string') queue.push(child)
    }
    for (const id of unplaced) {
      if (kept.has(id)) continue
      delete nodes[id]
      changed = true
    }
  }
  return changed ? { ...input, nodes } : input
}


/** The fewest words a heading cut at a boundary keeps, so a cut never leaves a stub. */
const HEADING_CUT_MIN_WORDS = 3
/** The least share of the ceiling a heading cut at a boundary keeps. */
const HEADING_CUT_MIN_SHARE = 0.3
/** Where a sentence ends: its stop is kept. */
const SENTENCE_END = /[.!?](?=\s)/g
/** Where a clause ends: the mark is dropped. */
const CLAUSE_END = /\s*(?:[,;:]|\s[—–-])\s/g

/**
 * The longest whole part of a heading that fits `limit`: up to the last
 * sentence that ends within it, else the last clause, or `null` where neither
 * does, or where what is left is a stub.
 */
function headingWithin(line: string, limit: number): string | null {
  const keeps = (head: string): boolean =>
    head.split(/\s+/).length >= HEADING_CUT_MIN_WORDS && head.length >= limit * HEADING_CUT_MIN_SHARE
  for (const [pattern, keepMark] of [
    [SENTENCE_END, true],
    [CLAUSE_END, false],
  ] as const) {
    let best: string | null = null
    for (const match of line.matchAll(pattern)) {
      const head = line.slice(0, (match.index ?? 0) + (keepMark ? match[0].length : 0)).trim()
      if (head.length > limit) break
      best = head
    }
    if (best !== null && keeps(best)) return best
  }
  return null
}

/**
 * A heading written past the headline ceiling, settled where it has one
 * reading (AGL-3596). The palette validator cuts such a line where the
 * ceiling falls, mid-word, and the check refuses the cut (rule 14,
 * `copy-cut-at-ceiling`); live guided starts' heroes stopped on it after
 * their re-ask. A heading whose first sentence or clause ends within the
 * ceiling is a whole line already, so it is kept to that, its later words
 * dropped: "Free inspections after a storm, with photos of every shingle we
 * replace and a written…" becomes "Free inspections after a storm". A heading
 * with no such boundary, or whose part within is a stub, is left for the
 * re-ask. Reads and returns the tree as the model wrote it.
 */
export function aiSettleCutHeadings(input: unknown): unknown {
  if (!isRecord(input) || !isRecord(input['nodes'])) return input
  const limit = Math.min(AI_PALETTE['muiTypography']?.textLimits?.['children'] ?? Infinity, AI_TEXT_LIMITS.headline)
  let nodes: Record<string, unknown> | null = null
  for (const [id, node] of Object.entries(input['nodes'])) {
    if (!isRecord(node) || node['componentId'] !== 'muiTypography' || !isRecord(node['props'])) continue
    const line = node['props']['children']
    if (!isHeadlineVariant(node['props']['variant']) || typeof line !== 'string') continue
    const trimmed = line.trim()
    if (trimmed.length <= limit || trimmed.includes('{{')) continue
    const head = headingWithin(trimmed, limit)
    if (head === null) continue
    nodes ??= { ...input['nodes'] }
    nodes[id] = { ...node, props: { ...node['props'], children: head } }
  }
  return nodes ? { ...input, nodes } : input
}

// ── Mechanical rules, settled in code (AGL-3660) ─────────────────────────

/** The inherited styles a repeated style may be carried once in, by the frame that holds every element repeating it (AGL-4076). */
const HOISTED_SX_KEYS = ['textAlign', 'color'] as const

/**
 * The elements that take each of those styles from their parent when they set
 * none themselves, which are also the frames that may carry one for the
 * elements they hold: none of them draws anything of its own in it.
 */
const INHERITS_SX: Readonly<Record<(typeof HOISTED_SX_KEYS)[number], ReadonlySet<string>>> = {
  // A Typography aligns as `inherit` unless its `align` says otherwise; a Card and a Paper set no alignment.
  textAlign: new Set(['muiTypography', 'muiBox', 'muiStack', 'muiGrid', 'muiContainer', 'section', 'div', 'muiCardContent', 'muiCard', 'muiPaper']),
  // A Card and a Paper paint their own text color, and a Button, a link and a list row theirs.
  color: new Set(['muiTypography', 'muiBox', 'muiStack', 'muiGrid', 'muiContainer', 'section', 'div', 'muiCardContent']),
}

/** A Typography's `align` values, which draw exactly what the same `sx` text alignment does. */
const TYPOGRAPHY_ALIGNS = new Set(['inherit', 'left', 'center', 'right', 'justify'])

/** An `sx` without one key. */
function sxWithout(sx: Record<string, unknown> | undefined, key: string): Record<string, unknown> {
  const rest = { ...(sx ?? {}) }
  delete rest[key]
  return rest
}

/**
 * THE RULES A CHECK WOULD REFUSE FOR AN ATTRIBUTE, SETTLED IN CODE (AGL-3660).
 *
 * A finding whose fix is one attribute, one level or one key, with nothing to
 * decide about what the page says, is applied before the check reads the
 * tree, as `aiSettleGridItems` sizes a container's items. A live Free guided
 * start's Portfolio page (2026-10-10) was refused for rule 16's `eager-image`:
 * the pictures step loaded every photo of the opening section eagerly, the
 * last pass reads the stored page and asks no model, and Try again could only
 * refuse the same page for the same reason. None of these is a choice a model
 * makes better than the code that knows the answer:
 *
 * - `eager-image` (16): only the tree's first image may load eagerly; every
 *   later one has `loading` unset, so the renderer loads it when reached;
 * - `autoplay-video` (16), its attribute half: `autoPlay` and `preload: auto`
 *   are taken off. A film with no poster still needs a picture, and is left;
 * - `extra-font` (16): an `sx` font family outside an email is taken off, so
 *   the element reads the theme's typography;
 * - `multiple-h1` and `skipped-heading` (11): every top-level heading after a
 *   page's first renders as an h2 (a layout's all do, a component's after its
 *   first), and a heading after it that skips a level renders one below the
 *   heading before it. Only the element changes (`component`): the variant,
 *   and so the look, is kept. A heading before a page's h1, and a page with no
 *   h1, are the model's to mend;
 * - `multiple-main` and `landmark-in-fragment` (11): a `main` landmark after
 *   the first, and any in a component, a form or an email, is unset;
 * - `grid-gap` (12): a Grid container's `sx` gap is taken off and becomes its
 *   `spacing` where it sets none, a number gap as itself, anything else 2,
 *   which is what the re-ask asks for;
 * - `link-color-on-band` (5): a link or a button whose words are drawn in its
 *   band's own family is given that family's contrast text as its `sx` color,
 *   which is what the re-ask asks for;
 * - `page-text-on-band` (5): words on a band in a family's main or dark shade
 *   whose `sx` color is a page text color (`text.secondary`) are given the
 *   family's contrast text, and a List Item Text's secondary words there take
 *   the row's own color (`secondaryColor: inherit`);
 * - `duplicated-inline-style` (16), where the style can be carried once
 *   without changing what is drawn (AGL-4076): when the elements repeating it
 *   are every element of one frame, its text alignment and its text color
 *   move to that frame, which they inherit from, and a Typography's text
 *   alignment becomes its `align`. Only where that leaves fewer repeats; a
 *   repeated padding, size or border has no single place to go and is still
 *   the re-ask's;
 * - `link-without-destination` and `link-fragment` (10), given `links`, the
 *   context the check reads links in (`aiSettleLinksWithoutDestination`).
 *
 * A tree with nothing to settle comes back as the same object, so settling is
 * idempotent; a node that is changed is copied, never edited in place.
 */
export function aiSettleMechanicalRules<T extends AiDoctrineTree>(
  tree: T,
  outputKind: AiOutputKind,
  links?: AiLinkSettleContext,
): T {
  if (!tree.nodes[tree.rootId]) return tree
  const nodes: Record<string, AiDoctrineNode> = { ...tree.nodes }
  const copied = new Set<string>()
  const edit = (id: string): AiDoctrineNode => {
    if (!copied.has(id)) {
      const node = nodes[id]
      nodes[id] = {
        ...node,
        ...(node.props ? { props: { ...node.props } } : {}),
        ...(node.sx ? { sx: { ...node.sx } } : {}),
      }
      copied.add(id)
    }
    return nodes[id]
  }
  const unsetProp = (id: string, name: string): void => {
    if (nodes[id].props?.[name] === undefined) return
    delete (edit(id).props as Record<string, unknown>)[name]
  }
  const setProp = (id: string, name: string, value: unknown): void => {
    if (nodes[id].props?.[name] === value) return
    const node = edit(id)
    node.props = { ...(node.props ?? {}), [name]: value }
  }
  const unsetSx = (id: string, name: string): void => {
    if (nodes[id].sx?.[name] === undefined) return
    delete (edit(id).sx as Record<string, unknown>)[name]
  }
  const visits = walkTree(tree)
  const email = outputKind === 'email'
  const framed = !email && outputKind !== 'form'
  const fragment = outputKind === 'component' || email || outputKind === 'form'

  let images = 0
  let mains = 0
  for (const { id, node } of visits) {
    // Rule 16: one eager image, the first; the rest load when they are reached.
    if (node.componentId === 'image') {
      images += 1
      if (images > 1 && node.props?.['loading'] === 'eager') unsetProp(id, 'loading')
    }
    // Rule 16: a film loads nothing before it is played.
    if (node.componentId === 'video') {
      if (node.props?.['autoPlay'] === true) unsetProp(id, 'autoPlay')
      if (node.props?.['preload'] === 'auto') unsetProp(id, 'preload')
    }
    // Rule 16: the theme's typography, outside an email.
    if (!email && node.sx?.['fontFamily'] !== undefined) unsetSx(id, 'fontFamily')
    // Rule 11: one main landmark, and none in what is placed inside pages.
    if (elementOf(node) === 'main') {
      mains += 1
      if (fragment || mains > 1) {
        if (node.props?.['component'] === 'main') unsetProp(id, 'component')
        if (node.props?.['element'] === 'main') unsetProp(id, 'element')
      }
    }
    // Rule 12: a container is spaced by its `spacing`, never an sx gap.
    if (framed && node.componentId === GRID && node.props?.['container'] === true) {
      const gap = GRID_GAP_SX_KEYS.find((key) => node.sx?.[key] !== undefined)
      if (gap) {
        const value = node.sx?.[gap]
        for (const key of GRID_GAP_SX_KEYS) unsetSx(id, key)
        if (node.props?.['spacing'] === undefined) setProp(id, 'spacing', typeof value === 'number' ? value : 2)
      }
    }
  }

  // Rule 11: the heading outline, in document order.
  if (framed) {
    const headings = visits
      .map((visit) => ({ id: visit.id, level: aiHeadingLevel(nodes[visit.id]) }))
      .filter((entry): entry is { id: string; level: number } => entry.level !== null)
    const page = outputKind === 'page' || outputKind === 'template'
    const firstH1 = headings.findIndex((heading) => heading.level === 1)
    // A page's outline is settled from its h1 on; a layout's and a component's from their first heading.
    const start = page ? firstH1 : 0
    let previous: number | null = page ? 0 : null
    for (let index = Math.max(start, 0); start >= 0 && index < headings.length; index += 1) {
      const heading = headings[index]
      // A page keeps its first h1, a component its first, and a layout none.
      const keepsH1 = outputKind !== 'layout' && index === firstH1
      let level = heading.level === 1 && !keepsH1 ? 2 : heading.level
      previous ??= level - 1
      if (level > previous + 1) level = previous + 1
      if (level !== heading.level) setProp(heading.id, 'component', `h${level}`)
      previous = level
    }
  }

  // Rule 5: a link's words in its band's contrast text, read on the tree as settled so far.
  if (framed) {
    const settled: AiDoctrineTree = { rootId: tree.rootId, nodes }
    for (const visit of walkTree(settled)) {
      if (!LINK_COMPONENTS.has(visit.node.componentId)) continue
      const family = linkWordsFamily(visit.node)
      const band = family ? bandOf(settled, visit) : null
      if (!band || band.family !== family) continue
      const node = edit(visit.id)
      node.sx = { ...(node.sx ?? {}), color: `${family}.contrastText` }
    }
    // Rule 5: words on a band in the band's contrast text, and a list's secondary words in the row's own color.
    for (const { id, family, part } of pageTextOnBands({ rootId: tree.rootId, nodes }, outputKind)) {
      if (part === 'secondary') {
        setProp(id, 'secondaryColor', 'inherit')
        continue
      }
      const node = edit(id)
      node.sx = { ...(node.sx ?? {}), color: `${family}.contrastText` }
    }
  }

  // Rule 16: a style a group of elements repeats, carried once where it draws the same (AGL-4076).
  if (framed) {
    const parentOf = new Map<string, string>()
    for (const visit of walkTree({ rootId: tree.rootId, nodes })) {
      const parent = visit.ancestors[visit.ancestors.length - 1]
      if (parent !== undefined) parentOf.set(visit.id, parent)
    }
    const heavy = (): number =>
      detectHeavyDocument({ rootId: tree.rootId, nodes }, outputKind).reduce(
        (sum, violation) => sum + (violation.nodeIds?.length ?? 0),
        0,
      )
    for (const group of duplicatedSxGroups({ rootId: tree.rootId, nodes })) {
      const style = nodes[group[0]]?.sx ?? {}
      const same = JSON.stringify(Object.keys(style).sort().map((name) => [name, style[name]]))
      const alike = group.every((id) => {
        const sx = nodes[id]?.sx ?? {}
        return JSON.stringify(Object.keys(sx).sort().map((name) => [name, sx[name]])) === same
      })
      if (!alike) continue
      const before = heavy()
      const replaced = new Map<string, AiDoctrineNode>()
      const wasCopied = new Set(copied)
      const put = (id: string, node: AiDoctrineNode): void => {
        if (!replaced.has(id)) replaced.set(id, nodes[id])
        nodes[id] = node
        copied.add(id)
      }
      const parent = parentOf.get(group[0])
      const held = parent !== undefined ? (nodes[parent]?.nodes ?? []).filter((child) => nodes[child]) : []
      const whole =
        parent !== undefined &&
        parent !== tree.rootId &&
        held.length === group.length &&
        group.every((id) => parentOf.get(id) === parent)
      for (const key of whole ? HOISTED_SX_KEYS : []) {
        const holder = nodes[parent as string]
        if (style[key] === undefined || !INHERITS_SX[key].has(holder.componentId)) continue
        if (!group.every((id) => INHERITS_SX[key].has(nodes[id].componentId))) continue
        const own = holder.sx?.[key]
        if (own !== undefined && JSON.stringify(own) !== JSON.stringify(style[key])) continue
        // A border drawn in the frame's own text color would take the new one.
        if (key === 'color' && Object.keys(holder.sx ?? {}).some((name) => /^(?:border|outline)/.test(name))) continue
        put(parent as string, { ...holder, sx: { ...(holder.sx ?? {}), [key]: style[key] } })
        for (const id of group) put(id, { ...nodes[id], sx: sxWithout(nodes[id].sx, key) })
      }
      for (const id of group) {
        const node = nodes[id]
        const align = node.sx?.['textAlign']
        if (node.componentId !== 'muiTypography' || typeof align !== 'string' || !TYPOGRAPHY_ALIGNS.has(align)) continue
        if (node.props?.['align'] !== undefined && node.props['align'] !== 'inherit') continue
        put(id, { ...node, props: { ...(node.props ?? {}), align }, sx: sxWithout(node.sx, 'textAlign') })
      }
      // Kept only where it leaves the page lighter by the rule's own measure.
      if (replaced.size && heavy() >= before) {
        for (const [id, node] of replaced) nodes[id] = node
        copied.clear()
        for (const id of wasCopied) copied.add(id)
      }
    }
  }

  const settled = copied.size ? ({ ...tree, nodes } as T) : tree
  return links ? aiSettleLinksWithoutDestination(settled, outputKind, links) : settled
}

/**
 * `aiSettleMechanicalRules` on a tree as the model wrote it, before the
 * palette validator reads it (AGL-3660), as `aiSettleWrittenGridItems` settles
 * its items. Anything that is no flat node map comes back as it was, and a
 * node whose shape is not a palette node's is read as nothing and left as written.
 * Given `links`, a link that goes nowhere is settled too (AGL-4076), and a
 * node that takes out is gone from the answer.
 */
export function aiSettleWrittenMechanicalRules(
  input: unknown,
  outputKind: AiOutputKind,
  links?: AiLinkSettleContext,
): unknown {
  if (!isRecord(input) || typeof input['rootId'] !== 'string' || !isRecord(input['nodes'])) return input
  const readable = Object.entries(input['nodes']).filter(
    ([, node]) =>
      isRecord(node) &&
      typeof node['componentId'] === 'string' &&
      (node['props'] === undefined || isRecord(node['props'])) &&
      (node['sx'] === undefined || isRecord(node['sx'])) &&
      (node['nodes'] === undefined ||
        (Array.isArray(node['nodes']) && node['nodes'].every((child) => typeof child === 'string'))),
  )
  const tree = {
    rootId: input['rootId'],
    nodes: Object.fromEntries(readable) as unknown as Record<string, AiDoctrineNode>,
  }
  const settled = aiSettleMechanicalRules(tree, outputKind, links)
  if (settled === tree) return input
  const nodes: Record<string, unknown> = { ...input['nodes'], ...settled.nodes }
  for (const id of Object.keys(tree.nodes)) if (!settled.nodes[id]) delete nodes[id]
  return { ...input, nodes }
}

export interface AiDoctrineTreeReport {
  ok: boolean
  /** The palette validator's result: the tree to store, its repairs and its id map. */
  tree: Extract<AiNodeTreeResult, { ok: true }> | null
  violations: AiDoctrineViolation[]
  score: AiOutputScore | null
  load: AiLoadEstimate | null
}

/**
 * The whole check on one emitted tree: the palette validator first, then
 * every tree rule, then the budget. `otherPages` are the trees generated
 * beside this one, for the across-pages half of rule 1.
 */
export function validateAiDoctrineTree(
  input: unknown,
  outputKind: AiOutputKind,
  context: AiDoctrineTreeContext = {},
  otherPages: readonly AiDoctrineTree[] = [],
): AiDoctrineTreeReport {
  const publish = detectPublishIntent(input)
  // Asked of the answer as written, because the palette validator drops an
  // element nobody lists and refuses a name nobody wrote in words no re-ask
  // can act on (AGL-3143).
  const disagreeing = detectDisagreeingNodes(input)
  if (disagreeing.length) {
    return { ok: false, tree: null, violations: [...disagreeing, ...publish], score: null, load: null }
  }
  const validated = validateAiNodeTree(input, AI_OUTPUT_SURFACE[outputKind], context)
  if (validated.ok === false) {
    return {
      ok: false,
      tree: null,
      violations: [
        {
          rule: null,
          code: `tree-${validated.code}`,
          message: `The answer could not be used as a ${outputKind}.`,
          detail: validated.error,
        },
        ...publish,
      ],
      score: null,
      load: null,
    }
  }
  const tree: AiDoctrineTree = {
    rootId: validated.rootId,
    nodes: validated.nodes as unknown as Record<string, AiDoctrineNode>,
  }
  // The validator's repairs name the nodes as they were written; every finding names the minted ids.
  const minted = new Map(Object.entries(validated.sourceIds).map(([id, source]) => [source, id]))
  const written = isRecord(input) && isRecord(input['nodes']) ? input['nodes'] : {}
  // What the model wrote of a node, by its minted id: the answer this check was
  // given, or what the caller says was written of a tree it stored first.
  const writtenOf = (id: string): unknown => {
    const source = validated.sourceIds[id] ?? id
    return context.writtenNode ? context.writtenNode(source) : written[source]
  }
  // A node as this check was given it, by its minted id: for a page as stored, what the page carries.
  const storedOf = (id: string): unknown => written[validated.sourceIds[id] ?? id]
  const violations = [
    ...publish,
    // A form's fields share a shape because a field IS one shape — a Form
    // Control over a Form Label and an answer — and a form places no
    // instances, so rule 1 has nothing to ask of one.
    ...(outputKind === 'form' ? [] : detectRepeatedSubtrees(tree, otherPages, context)),
    ...detectLayoutRegions(tree, outputKind),
    ...detectInlineForms(tree, outputKind),
    ...detectLiteralStyles(tree, outputKind),
    ...detectInvisibleLinks(tree, outputKind),
    ...detectPageTextOnBands(tree, outputKind),
    ...detectOffBrandEmail(tree, outputKind, context.brand),
    ...(context.ownWords ? [] : detectTypedData(tree)),
    ...detectUnfilledInstances(tree, context),
    ...detectImageSources(tree, context),
    ...detectUnrelatedScreenLinks(tree, outputKind, context),
    ...detectLinksWithoutDestination(tree, outputKind, context, writtenOf, storedOf),
    ...detectDocumentStructure(tree, outputKind),
    ...detectAdHocWidths(tree, outputKind),
    ...detectUnresponsiveGrids(tree, outputKind, writtenOf),
    ...(context.ownWords ? [] : detectOffVoiceCopy(aiTreeCopy(tree, context), context.framing)),
    ...(context.ownWords ? [] : detectPlaceholderTokens(tree, outputKind, context)),
    ...(context.ownWords && context.rewritten ? detectRewrittenCopy(tree, outputKind, context, context.rewritten) : []),
    ...detectCutLines(validated.repairs, written, (id) => minted.get(id) ?? id),
    ...(context.ownWords ? [] : detectDanglingWords(tree)),
    ...detectHeavyDocument(tree, outputKind, context),
    ...detectEmptyItems(tree),
  ]
  const score = scoreAiOutput(tree, outputKind, context)
  violations.push(...detectOverBudget(score, outputKind, tree, context))
  return {
    ok: violations.length === 0,
    tree: validated,
    violations,
    score,
    load: estimateAiOutputLoad(score, outputKind),
  }
}

// ── Plans ────────────────────────────────────────────────────────────────

type RecordKind =
  | 'component'
  | 'layout'
  | 'template'
  | 'form'
  | 'dataset'
  | 'collection'
  | 'screen'

const NAME_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'for',
  'to',
  'our',
  'your',
  'my',
  'us',
  'we',
  'page',
  'pages',
  'section',
  'new',
  'site',
  'block',
  'main',
])

function nameTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) =>
      word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word,
    )
    .filter((word) => !NAME_STOPWORDS.has(word))
}

/**
 * Whether two names name the same thing: the same words once filler is
 * dropped, or every word of a name of two or more words inside the other.
 */
export function aiNamesMatch(left: string, right: string): boolean {
  const a = new Set(nameTokens(left))
  const b = new Set(nameTokens(right))
  if (!a.size || !b.size) return false
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  return (
    [...small].every((word) => large.has(word)) &&
    (small.size === large.size || small.size >= 2)
  )
}

function inventoryKinds(inventory: AiSiteInventory | null): Map<string, RecordKind> {
  const kinds = new Map<string, RecordKind>()
  if (!inventory) return kinds
  const add = (rows: Array<{ id: string }>, kind: RecordKind) => {
    for (const row of rows) kinds.set(row.id, kind)
  }
  add(inventory.components, 'component')
  add(inventory.layouts, 'layout')
  add(inventory.templates, 'template')
  add(inventory.forms, 'form')
  add(inventory.datasets, 'dataset')
  add(inventory.collections, 'collection')
  add(inventory.screens, 'screen')
  return kinds
}

/** What a plan reference resolves to: an inventory record's kind, or a creation's. */
function refKind(
  ref: string | null,
  plan: AiBuildPlan,
  kinds: Map<string, RecordKind>,
): RecordKind | AiBuildPlanCreateKind | null {
  if (!ref) return null
  if (isAiPlanNewRef(ref)) return aiPlanCreateFor(plan, ref)?.kind ?? null
  return kinds.get(ref) ?? null
}

function sectionPaths(plan: AiBuildPlan) {
  return plan.screens.flatMap((screen, screenIndex) =>
    screen.sections.map((section, sectionIndex) => ({
      screen,
      screenIndex,
      section,
      path: `screens[${screenIndex}].sections[${sectionIndex}]`,
    })),
  )
}

const LAYOUT_REGION_NAME =
  /\b(?:site header|header|nav(?:igation)?|nav ?bar|footer|announcement(?: bar)?|cookie(?: notice| banner| consent)?|top ?bar)\b/i
const FORM_SECTION_NAME =
  /\bform\b|\bsign[- ]?up\b|\bsubscribe\b|\bnewsletter\b|\bcontact us\b|\b(?:get|request) a quote\b|\bregist(?:er|ration)\b|\b(?:en|in)quiry\b/i

/**
 * Rule 1 (plan): repeated items place a component, and a section two screens
 * share is one. A workspace that keeps no reusable components draws them in
 * their sections instead (AGL-3030), and nothing is refused.
 *
 * A job whose pages the layout language compiles (`repeatsCompiled`, a
 * build) is not asked for a component for a section's repeated items: the
 * compiler draws them in the section, compact where the plan places none, so
 * the page answers rule 1 itself (AGL-3660). Held to the first half anyway,
 * the canonical build request was refused twice for an About page's three
 * values (AGL-3616). A section two pages share is still one component.
 */
export function detectPlanRepeats(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  if (capabilities?.reusableComponents === false) return []
  const kinds = inventoryKinds(inventory)
  const violations: AiDoctrineViolation[] = []
  const placesComponent = (uses: string[]) =>
    uses.some((ref) => refKind(ref, plan, kinds) === 'component')
  const bound = (uses: string[]) =>
    uses.some((ref) => ['dataset', 'collection'].includes(String(refKind(ref, plan, kinds))))
  const repeated = capabilities?.repeatsCompiled
    ? []
    : sectionPaths(plan).filter(
        ({ section }) =>
          section.items >= AI_REPEAT_MIN_COUNT && !placesComponent(section.uses) && !bound(section.uses),
      )
  if (repeated.length) {
    violations.push({
      rule: 1,
      code: 'plan-repeated-items',
      message:
        'A section repeats items without a component. Plan one reusable component for the item, reuse one the site has, or bind the items to data.',
      paths: repeated.map((entry) => entry.path),
    })
  }
  const byName = new Map<string, ReturnType<typeof sectionPaths>>()
  for (const entry of sectionPaths(plan)) {
    const key = nameTokens(entry.section.name).join(' ')
    if (!key || LAYOUT_REGION_NAME.test(entry.section.name)) continue
    byName.set(key, [...(byName.get(key) ?? []), entry])
  }
  for (const entries of byName.values()) {
    const screens = new Set(entries.map((entry) => entry.screenIndex))
    if (screens.size < 2) continue
    const shared = entries
      .map((entry) => entry.section.uses.filter((ref) => refKind(ref, plan, kinds) === 'component'))
      .reduce((common, refs) => common.filter((ref) => refs.includes(ref)))
    if (shared.length) continue
    violations.push({
      rule: 1,
      code: 'plan-section-across-screens',
      message: `The "${entries[0].section.name}" section is planned on ${screens.size} pages. Plan it as one reusable component and place it on each.`,
      paths: entries.map((entry) => entry.path),
    })
  }
  return violations
}

/** The fewest sections of one item, side by side and of one kind, that are one list split apart. */
export const AI_SPLIT_LIST_MIN_SECTIONS = 2

/** A section name's label: what comes before a colon or a spaced dash, as "practice area" in "practice area: family law". */
const SECTION_LABEL = /^(.+?)\s*(?::|\s[-–—])\s*\S/

/** A name for many of what a name names one of. */
function pluralOf(name: string): string {
  const words = name.trim()
  if (/s$/i.test(words)) return words
  return /[^aeiou]y$/i.test(words) ? `${words.slice(0, -1)}ies` : `${words}s`
}

/**
 * What kind of item a section of one item shows, for telling a list split
 * into sections apart from sections that each show one different thing: the
 * components it places, else the label its name gives the item. `null` when
 * neither says, or when the section binds its item to data.
 */
function sectionItemKind(
  section: AiBuildPlanSection,
  plan: AiBuildPlan,
  kinds: Map<string, RecordKind>,
  inventory: AiSiteInventory | null,
): { key: string; name: string; components: string[] } | null {
  if (section.uses.some((ref) => ['dataset', 'collection'].includes(String(refKind(ref, plan, kinds))))) return null
  const label = SECTION_LABEL.exec(section.name)?.[1]?.trim() ?? ''
  const components = section.uses.filter((ref) => refKind(ref, plan, kinds) === 'component')
  if (components.length) {
    const [first] = components
    const named = isAiPlanNewRef(first)
      ? aiPlanCreateFor(plan, first)?.name
      : inventory?.components.find((row) => row.id === first)?.name
    return {
      key: `component:${components.map((ref) => ref.toLowerCase()).sort().join('|')}`,
      name: pluralOf(label || named || first),
      components,
    }
  }
  const words = nameTokens(label).join(' ')
  return words ? { key: `label:${words}`, name: pluralOf(label), components: [] } : null
}

/**
 * Rule 1 (plan): a list is one section whose items repeat (AGL-3071). A
 * section's `items` counts what it repeats, so two or more sections side by
 * side that each show one item of the same kind — the same component, or a
 * name that labels the same kind of item — are one list split apart. A live
 * Free About page planned "the four areas we practice" as four sections of one
 * item: none was drawn from the one written-once item a repeated section is
 * built from, and the four came out in three different shapes. The re-ask
 * names the sections and gives the one section to plan instead. Where the
 * workspace keeps reusable components, a list long enough for rule 1 places
 * one for its item, so the section it gives places one too.
 *
 * Sections of several items are never joined: two lists that share a card
 * are two lists, and rule 8 counts each within its own section (AGL-3061).
 */
export function detectPlanSplitLists(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const violations: AiDoctrineViolation[] = []
  plan.screens.forEach((screen, screenIndex) => {
    let run: Array<{ index: number; kind: NonNullable<ReturnType<typeof sectionItemKind>> }> = []
    const close = () => {
      if (run.length >= AI_SPLIT_LIST_MIN_SECTIONS) {
        const names = run.map(({ index }) => `"${screen.sections[index].name}"`)
        const listed = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        const [{ kind }] = run
        // Rule 1 asks a list this long on a workspace that keeps components to place one for its item.
        const component =
          !kind.components.length &&
          capabilities?.reusableComponents !== false &&
          !capabilities?.repeatsCompiled &&
          run.length >= AI_REPEAT_MIN_COUNT
        const section = { name: kind.name, uses: component ? ['new:<name>'] : kind.components, items: run.length }
        const instead = component
          ? `, placing one reusable component for the item: reuse one the site has by its id, or declare one in create and place it as new:<name>, as in ${JSON.stringify(section)}.`
          : `: ${JSON.stringify(section)}.`
        violations.push({
          rule: 1,
          code: 'plan-split-list',
          message: `The sections ${listed} each show one item of the same kind, so they are one list split apart. Plan them as one section whose ${run.length} items repeat${instead}`,
          paths: run.map(({ index }) => `screens[${screenIndex}].sections[${index}]`),
        })
      }
      run = []
    }
    screen.sections.forEach((section, index) => {
      const kind = section.items === 1 ? sectionItemKind(section, plan, kinds, inventory) : null
      if (!kind || (run.length && run[0].kind.key !== kind.key)) close()
      if (kind) run.push({ index, kind })
    })
    close()
  })
  return violations
}

/** Where the plan's sections place a record of one kind, as `screens[0].sections[1].uses[0]`. */
function placementsOf(
  plan: AiBuildPlan,
  kinds: Map<string, RecordKind>,
  kind: RecordKind,
): string[] {
  return sectionPaths(plan).flatMap(({ section, path }) =>
    section.uses.flatMap((ref, index) =>
      refKind(ref, plan, kinds) === kind ? [`${path}.uses[${index}]`] : [],
    ),
  )
}

/** A creation's name as a reference may spell it: letters and digits only. */
function creationKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/**
 * A `new:` reference that spells a creation differently — `new:cake-order-form`
 * for "Cake order form" (a live bakery plan, 2026-10-07) — is pointed at that
 * creation before the rules read the plan, when exactly one creation matches
 * it with case, spaces and punctuation ignored. Two that match, or none, are
 * left for the rules to ask about.
 *
 * So is a creation named without its prefix — `Contact form` in a section's
 * uses for the "Contact form" the plan creates — where the name is no record
 * the site has (AGL-3660). A re-asked plan told to place its form "by id"
 * can answer with the form's bare name, which is no reference at all.
 */
export function aiSettlePlanRefs(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null = null,
): AiBuildPlan {
  if (!plan.create.length) return plan
  const kinds = inventoryKinds(inventory)
  const resolve = (ref: string | null): string | null => {
    if (!ref || kinds.has(ref) || aiPlanCreateFor(plan, ref)) return ref
    const key = creationKey(isAiPlanNewRef(ref) ? ref.slice('new:'.length) : ref)
    if (!key) return ref
    const matches = plan.create.filter((entry) => creationKey(entry.name) === key)
    return matches.length === 1 ? `new:${matches[0].name}` : ref
  }
  let changed = false
  const settle = (ref: string | null): string | null => {
    const next = resolve(ref)
    if (next !== ref) changed = true
    return next
  }
  const screens = plan.screens.map((screen) => ({
    ...screen,
    layout: settle(screen.layout),
    template: settle(screen.template),
    sections: screen.sections.map((section) => ({
      ...section,
      uses: section.uses.map((ref) => settle(ref) ?? ref),
    })),
  }))
  return changed ? { ...plan, screens } : plan
}

/**
 * References to nothing at all are taken out before the rules read the plan
 * (AGL-3845), where each has one reading. The live Free candle-shop start of
 * 2026-10-16, on an empty site, reused a layout `laySite` and duplicated a
 * page `scrStarter` the site does not have, and wrote what each section
 * shows into its uses ("hero", "product grid", "help text"). It was refused
 * for the unknown records, and the Free wall's trim, which never takes a
 * section that places something, could take none of them.
 *
 * - A reuse of a record the site does not have is dropped, and a page laid
 *   out in it names no layout, for the layouts settle to place.
 * - A page duplicated from a page the site does not have starts fresh.
 * - A section's use that names no record the site has and no creation of the
 *   plan is a description, not a reference, and comes out.
 *
 * Runs after `aiSettlePlanRefs`, so a creation spelled another way is
 * already pointed at, never dropped.
 */
export function aiSettlePlanUnknownIds(plan: AiBuildPlan, inventory: AiSiteInventory | null): AiBuildPlan {
  const kinds = inventoryKinds(inventory)
  const reuse = plan.reuse.filter((entry) => entry.kind === 'theme' || kinds.get(entry.id) === entry.kind)
  const dropped = new Set(plan.reuse.filter((entry) => !reuse.includes(entry)).map((entry) => entry.id))
  const names = (ref: string | null | undefined): boolean =>
    !!ref && (kinds.has(ref) || !!aiPlanCreateFor(plan, ref) || !!aiPlanItemFor(plan, ref) || (isAiPlanNewRef(ref) && !dropped.has(ref)))
  let changed = reuse.length !== plan.reuse.length
  const screens = plan.screens.map((screen) => {
    const layout = screen.layout && dropped.has(screen.layout) ? null : screen.layout
    const duplicateOf = screen.duplicateOf && !kinds.has(screen.duplicateOf) ? null : screen.duplicateOf
    const sections = screen.sections.map((section) => {
      const uses = section.uses.filter(names)
      return uses.length === section.uses.length ? section : { ...section, uses }
    })
    if (layout === screen.layout && duplicateOf === screen.duplicateOf && sections.every((one, index) => one === screen.sections[index])) {
      return screen
    }
    changed = true
    return { ...screen, layout, duplicateOf, sections }
  })
  return changed ? { ...plan, reuse, screens } : plan
}

/**
 * What customers say, which no dataset of the site's holds: a review, a
 * testimonial, a rating, a quote (AGL-3616). A job never writes them for the
 * people who did not, so a dataset of them is one nothing can seed.
 */
export const AI_DATASET_SAID_NAME = /\b(reviews?|testimonials?|ratings?|quotes?|stars?|endorsements?)\b/i

/**
 * A plan that creates more datasets than this job may make is settled in
 * code, never re-asked (AGL-3616). The live eval of 2026-10-10 refused a
 * dental practice's plan four times over for a fourth dataset, and a food
 * bank's re-ask for one broke a layout rule its first answer had kept.
 *
 * A dataset of what customers say (`AI_DATASET_SAID_NAME`, in its name or a
 * field) is let go first, whatever the cap: both of those plans made one of
 * testimonials, which nothing may seed.
 *
 * The datasets kept are the most useful: the ones the most sections list,
 * a record template counting double, plan order breaking ties. Each one let
 * go leaves the plan whole — its `new:` reference comes off every section,
 * a record template of it becomes a page of its own, and a section that
 * listed it shows fewer items than rule 8 binds, so its items are written
 * out on the page. Where the job may create no dataset at all, rule 7 still
 * asks, as it does for any creation.
 */
export function aiSettlePlanDatasets(plan: AiBuildPlan, capabilities: AiPlanCapabilities | null = null): AiBuildPlan {
  const entry = capabilities?.create.dataset
  if (!entry?.allowed) return plan
  const cap = Math.min(capabilities?.datasetsMax ?? Infinity, entry.left ?? Infinity)
  const datasets = plan.create.filter((one) => one.kind === 'dataset')
  // A dataset a form writes to holds what visitors send (AGL-3616): its
  // fields may well be a rating or a quote request, and nothing seeds it.
  const forForms = aiPlanFormDatasetNames(plan)
  const said = (one: (typeof datasets)[number]) =>
    !forForms.has(one.name.trim().toLowerCase()) &&
    (AI_DATASET_SAID_NAME.test(one.name) || one.fields.some((field) => AI_DATASET_SAID_NAME.test(field)))
  if (!datasets.some(said) && (!Number.isFinite(cap) || datasets.length <= cap)) return plan
  const named = (ref: string | null | undefined, name: string) =>
    !!ref && isAiPlanNewRef(ref) && ref.slice('new:'.length).trim().toLowerCase() === name.trim().toLowerCase()
  // A form's dataset counts as much as a record template: the form the
  // person asked for is built around it.
  const score = (name: string) =>
    (forForms.has(name.trim().toLowerCase()) ? 2 : 0) +
    plan.screens.reduce(
      (total, screen) =>
        total +
        (named(screen.record?.dataset, name) ? 2 : 0) +
        screen.sections.filter((section) => section.uses.some((ref) => named(ref, name))).length,
      0,
    )
  const ranked = datasets
    .filter((one) => !said(one))
    .map((one, index) => ({ name: one.name, index, score: score(one.name) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
  const kept = new Set(ranked.slice(0, Math.max(0, cap)).map((one) => one.name.trim().toLowerCase()))
  const dropped = new Set(datasets.map((one) => one.name.trim().toLowerCase()).filter((name) => !kept.has(name)))
  const isDropped = (ref: string | null | undefined) => [...dropped].some((name) => named(ref, name))
  return {
    ...plan,
    create: plan.create
      .filter((one) => one.kind !== 'dataset' || !dropped.has(one.name.trim().toLowerCase()))
      // A form whose dataset was let go sends its submissions to the Inbox only.
      .map((one) => (one.kind === 'form' && isDropped(one.writesTo) ? withoutWritesTo(one) : one)),
    screens: plan.screens.map((screen) => ({
      ...screen,
      record: screen.record && isDropped(screen.record.dataset) ? null : screen.record,
      sections: screen.sections.map((section) =>
        section.uses.some(isDropped)
          ? {
              ...section,
              uses: section.uses.filter((ref) => !isDropped(ref)),
              items: Math.min(section.items, AI_TYPED_LIST_MIN_ITEMS - 1),
            }
          : section,
      ),
    })),
  }
}

/** A creation with no `writesTo`, as a plan that never said one reads. */
function withoutWritesTo<T extends { writesTo?: string | null }>(creation: T): T {
  const rest = { ...creation }
  delete rest.writesTo
  return rest
}

/**
 * A form's dataset, settled in code before the rules read the plan
 * (AGL-3616, Zach 2026-10-10: Aglyn AI's forms write to its datasets).
 *
 *  - A `writesTo` that names nothing the form can write to comes off: a
 *    `new:` of no dataset this plan creates, an id the inventory does not
 *    hold, or a dataset this job may not create. The form is then the
 *    form it always was, its submissions in the Inbox. A dataset the
 *    inventory holds, named by its name rather than its id, is given its id.
 *  - A dataset this plan creates for a form holds the people who send it:
 *    no page lists it and none is its record template, so its `new:` comes
 *    off every section and record that named it, and a section that listed
 *    it shows fewer items than rule 8 binds.
 */
export function aiSettlePlanFormDatasets(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiBuildPlan {
  if (!plan.create.some((one) => one.kind === 'form' && one.writesTo)) return plan
  const held = inventory?.datasets ?? []
  const creatable = !capabilities || capabilities.create.dataset.allowed
  let changed = false
  const create = plan.create.map((one) => {
    if (one.kind !== 'form' || !one.writesTo) return one
    const ref = one.writesTo.trim()
    if (isAiPlanNewRef(ref)) {
      if (creatable && aiPlanCreateFor(plan, ref)?.kind === 'dataset') return one
      // A build's dataset item, which the data plugin's operation makes.
      if (aiPlanItemFor(plan, ref)?.op === AI_PLAN_DATASET_ITEM_OP) return one
    } else {
      if (held.some((row) => row.id === ref)) return one
      const byName = held.find((row) => aiNamesMatch(row.name, ref))
      if (byName) {
        changed = true
        return { ...one, writesTo: byName.id }
      }
    }
    changed = true
    return withoutWritesTo(one)
  })
  const settled = { ...plan, create }
  const forForms = aiPlanFormDatasetNames(settled)
  const listsOne = (ref: string | null | undefined) =>
    isAiPlanNewRef(ref) && forForms.has(ref.slice('new:'.length).trim().toLowerCase())
  const screens = plan.screens.map((screen) => {
    const record = screen.record && listsOne(screen.record.dataset) ? null : screen.record
    const sections = screen.sections.map((section) =>
      section.uses.some(listsOne)
        ? {
            ...section,
            uses: section.uses.filter((ref) => !listsOne(ref)),
            items: Math.min(section.items, AI_TYPED_LIST_MIN_ITEMS - 1),
          }
        : section,
    )
    if (record === screen.record && sections.every((section, index) => section === screen.sections[index])) return screen
    changed = true
    return { ...screen, record, sections }
  })
  return changed ? { ...settled, screens } : plan
}

/**
 * A page that names no layout, on a site where only one layout can frame it,
 * is put in that layout before the rules read the plan (2026-10-07). The
 * model sometimes leaves one page's layout empty — a live run's bookkeeper
 * plan did, beside a layout it created — and rule 2 refused the whole plan
 * for a choice with one answer. That answer exists only on a site with no
 * layout whose plan creates exactly one, which is every guided start. Where
 * the site has a layout of its own, a page that names none may mean another,
 * so the rule still asks.
 */
export function aiSettlePlanLayouts(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiBuildPlan {
  if (!inventory || inventory.layouts.length > 0 || !plan.screens.length) return plan
  const kinds = inventoryKinds(inventory)
  const created = plan.create.filter((entry) => entry.kind === 'layout')
  const unlaid = plan.screens.filter((screen) => refKind(screen.layout, plan, kinds) !== 'layout')
  if (!unlaid.length) return plan
  if (created.length === 1) {
    const only = `new:${created[0].name}`
    return {
      ...plan,
      screens: plan.screens.map((screen) =>
        refKind(screen.layout, plan, kinds) === 'layout' ? screen : { ...screen, layout: only },
      ),
    }
  }
  // No layout planned at all on a site with none (a live dental plan named
  // "default" for both pages, twice): the site's one shared header and footer
  // is planned for it, with every region a layout is built of, and every page
  // goes in it. Only where this job may create a layout.
  const mayCreateLayout = !capabilities || capabilities.create.layout.allowed
  if (created.length > 0 || !mayCreateLayout) return plan
  const taken = new Set(plan.create.map((entry) => entry.name.toLowerCase()))
  const name = taken.has('site layout') ? 'Site header and footer' : 'Site layout'
  return {
    ...plan,
    create: [
      {
        kind: 'layout',
        name,
        why: 'Every page shares one header, navigation and footer.',
        duplicateOf: null,
        fields: ['header', 'nav', 'main', 'footer'],
      },
      ...plan.create,
    ],
    screens: plan.screens.map((screen) => ({ ...screen, layout: `new:${name}` })),
  }
}

/**
 * A section that places a layout — what rule 2's `plan-layout-in-section`
 * reads as one: a site layout's id, or a `new:` layout the plan creates — has
 * it taken out of its uses before the rules read the plan (AGL-3807), where
 * the rule's own answer, "name it as the page's layout", has only one
 * reading. A live Free start of 2026-10-15 ("a family dental practice") put
 * both pages in the site's layout and named that layout again in every
 * section that placed no form, and was refused on both attempts.
 *
 *  - The page names that same layout: it comes out of the sections, and the
 *    page is otherwise as it was.
 *  - The page names no layout, or a reference that resolves to nothing: the
 *    one layout its sections named becomes the page's.
 *  - The page names a different layout, a record of another kind, or its
 *    sections name two layouts: there is more than one answer, so the page is
 *    left for the rule to ask about.
 *
 * A section left with no uses is one that places nothing, as plenty do.
 */
export function aiSettlePlanLayoutsInSections(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
): AiBuildPlan {
  const kinds = inventoryKinds(inventory)
  const isLayout = (ref: string | null) => refKind(ref, plan, kinds) === 'layout'
  // One layout, however a reference spells it.
  const layoutKey = (ref: string) => (isAiPlanNewRef(ref) ? `new:${aiPlanCreateFor(plan, ref)?.name ?? ref}` : ref)
  let changed = false
  const screens = plan.screens.map((screen) => {
    const placed = [
      ...new Set(screen.sections.flatMap((section) => section.uses.filter(isLayout).map(layoutKey))),
    ]
    if (placed.length !== 1) return screen
    const own = screen.layout?.trim() ? screen.layout : null
    if (own !== null && refKind(own, plan, kinds) !== null && (!isLayout(own) || layoutKey(own) !== placed[0])) {
      return screen
    }
    changed = true
    return {
      ...screen,
      layout: isLayout(own) ? own : placed[0],
      sections: screen.sections.map((section) =>
        section.uses.some(isLayout) ? { ...section, uses: section.uses.filter((ref) => !isLayout(ref)) } : section,
      ),
    }
  })
  return changed ? { ...plan, screens } : plan
}

/**
 * A page section that is a layout region — a header, navigation or footer,
 * read by the name rule 2's `plan-layout-region-section` reads — is taken off
 * the page before the rules read the plan (AGL-3750). The region is already
 * the layout's, so the rule's own answer, "take the section off the page", is
 * the only one: a live Free start of 2026-10-12 (a bakery that sells cakes to
 * order) planned a Header and a Footer on its pages three times and stopped.
 *
 * Only a section that places nothing, or nothing but a layout (which rule 2
 * refuses placing as well), is taken off: one that places a form or a
 * component may be a band misnamed, so the rule still asks. A page whose
 * every section is a region keeps them all, and is re-asked as before, since
 * a page of no sections has no answer here. A home this leaves under its
 * fewest sections, or a Free plan still past its wall, is the existing
 * checks' to settle or refuse.
 */
export function aiSettlePlanLayoutRegionSections(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
): AiBuildPlan {
  const kinds = inventoryKinds(inventory)
  const removable = (section: AiBuildPlan['screens'][number]['sections'][number]) =>
    LAYOUT_REGION_NAME.test(section.name) &&
    section.uses.every((ref) => refKind(ref, plan, kinds) === 'layout')
  let changed = false
  const screens = plan.screens.map((screen) => {
    const kept = screen.sections.filter((section) => !removable(section))
    if (kept.length === screen.sections.length || !kept.length) return screen
    changed = true
    return { ...screen, sections: kept }
  })
  return changed ? { ...plan, screens } : plan
}

/**
 * A section that shows the work — a gallery, a portfolio, selected works, by
 * the name `aiSiteSectionShowsWork` reads — planned with fewer pieces than
 * the job's `galleryMinItems` is raised to it before the rules read the plan
 * (AGL-3754). The site start's `plan-empty-gallery` refusal names one answer,
 * "plan it with three to six items", and the fewest is the one that keeps
 * the plan's own count closest: a section's items move no section cap, Free
 * wall or credit figure, which count sections and pages.
 *
 * A section the rule reads as one item of a list split into sections is
 * left for rule 1's re-ask to join, as the Free wall's trim leaves it: raised
 * here, it would hide the split. A job that sets no `galleryMinItems` (every
 * job but a site start) is returned unchanged.
 */
export function aiSettlePlanGalleries(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiBuildPlan {
  const least = capabilities?.galleryMinItems ?? 0
  const thin = (section: AiBuildPlanSection) => aiSiteSectionShowsWork(section.name) && section.items < least
  if (!plan.screens.some((screen) => screen.sections.some(thin))) return plan
  const split = new Set(detectPlanSplitLists(plan, inventory, capabilities).flatMap((violation) => violation.paths ?? []))
  let changed = false
  const screens = plan.screens.map((screen, screenIndex) => {
    if (!screen.sections.some(thin)) return screen
    return {
      ...screen,
      sections: screen.sections.map((section, sectionIndex) => {
        if (!thin(section) || split.has(`screens[${screenIndex}].sections[${sectionIndex}]`)) return section
        changed = true
        return { ...section, items: least }
      }),
    }
  })
  return changed ? { ...plan, screens } : plan
}

/** A saved form a plan section could place: one the plan creates, or one the site has. */
interface AiPlanFormChoice {
  /** As a section's uses names it: `new:<name>` or the inventory id. */
  ref: string
  name: string
  created: boolean
}

/** Every saved form a plan could place, the plan's own creations first. */
function planFormChoices(plan: AiBuildPlan, inventory: AiSiteInventory | null): AiPlanFormChoice[] {
  return [
    ...plan.create
      .filter((entry) => entry.kind === 'form')
      .map((entry) => ({ ref: `new:${entry.name}`, name: entry.name, created: true })),
    ...(inventory?.forms ?? []).map((form) => ({ ref: form.id, name: form.name, created: false })),
  ]
}

/** The form a plan's own words would name for a section's reference, so placements count alike. */
function formChoiceKey(ref: string, plan: AiBuildPlan): string {
  const created = isAiPlanNewRef(ref) ? aiPlanCreateFor(plan, ref) : undefined
  return created ? `new:${created.name}` : ref
}

/**
 * The form a section that collects answers places: the one whose name shares
 * the most words with the section's ("Commission inquiry" → "Commission
 * inquiry form"), then the one the plan already places most, then the plan's
 * own creation over a form the site has. `null` when there is none.
 */
function bestPlanForm(
  section: AiBuildPlanSection,
  choices: readonly AiPlanFormChoice[],
  placed: ReadonlyMap<string, number>,
): AiPlanFormChoice | null {
  const words = new Set(nameTokens(section.name).filter((word) => word !== 'form'))
  const score = (choice: AiPlanFormChoice) =>
    nameTokens(choice.name).filter((word) => word !== 'form' && words.has(word)).length
  const ranked = [...choices].sort(
    (a, b) =>
      score(b) - score(a) ||
      (placed.get(b.ref) ?? 0) - (placed.get(a.ref) ?? 0) ||
      Number(b.created) - Number(a.created),
  )
  return ranked[0] ?? null
}

/** The contact form a plan is given when a section collects answers and the plan makes no form. */
export const AI_PLAN_SETTLED_FORM = {
  name: 'Contact form',
  why: 'Visitors need a way to reach the owner, and the site has no saved form for it.',
  fields: ['name', 'email', 'message'],
} as const

/**
 * A section that collects answers and places no saved form is given one
 * before the rules read the plan (AGL-3660), rather than failing the build.
 * A production guided start for a ceramic artist's portfolio (2026-10-09,
 * five pages, 94 credits refunded) planned a section that asks for
 * commissions on its work page without placing the contact form the plan
 * made for its Contact page; the answer and its re-ask both did, and rule 3
 * failed the whole site for one section.
 *
 * The section places, in order of preference:
 * 1. the form whose name best matches it, among those the plan creates and
 *    the site has, preferring one the plan already places — so a guided
 *    start, which makes one form, places that same form again rather than a
 *    second one;
 * 2. where there is no form at all and this job may create one, a form the
 *    plan now creates: named for the `new:` reference the section already
 *    holds when it names a form it never declared, the contact form
 *    otherwise.
 *
 * Nothing is taken out of the plan: the section keeps its name, its other
 * uses and its items. Where the site has no form and the job may create none,
 * rule 3 asks for nothing (AGL-3596), and neither does this. A section whose
 * uses are already full is left for the rule to ask about.
 */
export function aiSettlePlanForms(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiBuildPlan {
  if (!aiPlanCanPlaceForm(inventory, capabilities)) return plan
  const kinds = inventoryKinds(inventory)
  const unbound = (current: AiBuildPlan) =>
    sectionPaths(current).filter(
      ({ section }) =>
        FORM_SECTION_NAME.test(section.name) &&
        section.uses.length < AI_BUILD_PLAN_LIMITS.uses &&
        !section.uses.some((ref) => refKind(ref, current, kinds) === 'form'),
    )
  const first = unbound(plan)
  if (!first.length) return plan
  let next = plan
  if (!planFormChoices(next, inventory).length) {
    if (capabilities && !capabilities.create.form.allowed) return plan
    // A form the section already names and the plan never declared is the form it meant.
    const named = first
      .flatMap(({ section }) => section.uses)
      .find((ref) => isAiPlanNewRef(ref) && !aiPlanCreateFor(next, ref) && !aiPlanItemFor(next, ref))
    const taken = new Set(next.create.map((entry) => entry.name.toLowerCase()))
    const name = named
      ? named.slice('new:'.length).trim()
      : taken.has(AI_PLAN_SETTLED_FORM.name.toLowerCase())
        ? 'Get in touch form'
        : AI_PLAN_SETTLED_FORM.name
    next = {
      ...next,
      create: [
        ...next.create,
        {
          kind: 'form',
          name,
          why: AI_PLAN_SETTLED_FORM.why,
          duplicateOf: null,
          fields: [...AI_PLAN_SETTLED_FORM.fields],
        },
      ],
    }
  }
  const choices = planFormChoices(next, inventory)
  const placed = new Map<string, number>()
  for (const { section } of sectionPaths(next)) {
    for (const ref of section.uses) {
      if (refKind(ref, next, kinds) !== 'form') continue
      const key = formChoiceKey(ref, next)
      placed.set(key, (placed.get(key) ?? 0) + 1)
    }
  }
  const settle = new Map<string, string>()
  for (const { section, path } of unbound(next)) {
    const form = bestPlanForm(section, choices, placed)
    if (form) settle.set(path, form.ref)
  }
  if (!settle.size) return next
  return {
    ...next,
    screens: next.screens.map((screen, screenIndex) => ({
      ...screen,
      sections: screen.sections.map((section, sectionIndex) => {
        const ref = settle.get(`screens[${screenIndex}].sections[${sectionIndex}]`)
        if (!ref) return section
        // The undeclared reference the form was named for now names it; any other stays.
        const uses = section.uses.some((use) => formChoiceKey(use, next) === ref) ? section.uses : [...section.uses, ref]
        return { ...section, uses }
      }),
    })),
  }
}

/** A page whose title or address says it is where a visitor gets in touch. */
const CONTACT_PAGE_NAME =
  /\b(?:contact|get in touch|book(?:ing)?|reserve|reservations?|visit|enroll|enrol|register|rsvp|inquir(?:e|y)|enquir(?:e|y)|quote|appointments?|join|start a project|hire)\b/i

/** A section name's words that ask for a form, and what each reads as once the form is on another page. */
const HOME_FORM_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\s*(?:,\s*)?\b(?:with|and|plus|including|via|through)\s+(?:an?\s+|the\s+|our\s+)?(?:[\p{L}-]+\s+){0,3}?form\b/giu, ''],
  [/\b(?:(?:contact|inquiry|enquiry|booking|consultation|request|quote|lead|intake|reservation|appointment)\s+)?form\b/gi, ''],
  [/\bcontact us\b/gi, 'get in touch'],
  [/\b(?:get|request) a quote\b/gi, 'quote call to action'],
  [/\b(?:en|in)quiry\b/gi, 'call to action'],
  [/\bregist(?:er|ration)\b/gi, 'call to action'],
]

/** A home section's name once the form it asked for lives on another page: still what it was about, never a form. */
function homeSectionWithoutForm(name: string, last: boolean): string {
  let next = name
  for (const [words, instead] of HOME_FORM_WORDS) next = next.replace(words, instead)
  next = next.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—:,&+]+|[\s\-–—:,&+]+$/g, '').trim()
  if (!next || FORM_SECTION_NAME.test(next) || !/\p{L}/u.test(next)) return last ? 'Closing call to action' : 'Call to action'
  return next.charAt(0).toUpperCase() + next.slice(1)
}

/**
 * The home page places no form where another page holds it (AGL-3899).
 *
 * Told that one form may be placed on several pages, 17 of the 22 newest
 * production site starts (2026-10-12 → 10-16) placed the contact form on the
 * home as well as on its Contact page, 16 of them in the last band, so every
 * home ended on the same form. The form belongs to the page a visitor opens
 * to get in touch (`aiLayoutFormPageOfPlan` already sends every call to
 * action there); the home closes with a call to action whose button links it.
 *
 * Settled, never re-asked, after the forms are (`aiSettlePlanForms`), once
 * the plan's references are resolved:
 *  - where another page places the form, every home section that places it
 *    takes it out of its uses, and a section named for the form is renamed
 *    for what it still is — "Closing call to action with contact form" is
 *    the closing call to action, "Contact us" is get in touch — so rule 3
 *    asks for nothing;
 *  - where no other page places it but one reads as the contact page (its
 *    title or address: Contact, Book, Visit, Enroll…), the form moves there,
 *    into the section that reads as a way to reach the business, else its
 *    last;
 *  - where neither, the home keeps it: a missing form is never invented,
 *    and a form with no page is no form at all.
 * A section named for a sign-up or a newsletter keeps what it places: that
 * is a different ask, and a store's sign-up is its own platform part.
 *
 * `keep` is a start whose home keeps its form: a one-page site, a landing
 * or coming-soon page, or a brief that asks for it there.
 */
export function aiSettlePlanHomeForms(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  options: { keep: boolean },
): AiBuildPlan {
  if (options.keep || plan.screens.length < 2) return plan
  const homeIndex = plan.screens.findIndex((screen) => screen.slug.trim().replace(/^\/+|\/+$/g, '') === '')
  if (homeIndex < 0) return plan
  const kinds = inventoryKinds(inventory)
  const isForm = (ref: string) => refKind(ref, plan, kinds) === 'form'
  const signup = (name: string) => NEWSLETTER_NAME.test(name)
  const home = plan.screens[homeIndex]
  const placing = home.sections.flatMap((section, index) =>
    !signup(section.name) && section.uses.some(isForm) ? [index] : [],
  )
  if (!placing.length) return plan
  let screens = plan.screens
  const elsewhere = screens.some(
    (screen, index) => index !== homeIndex && screen.sections.some((section) => section.uses.some(isForm)),
  )
  if (!elsewhere) {
    const target = screens.findIndex(
      (screen, index) => index !== homeIndex && screen.sections.length > 0 && CONTACT_PAGE_NAME.test(`${screen.title} ${screen.slug.replace(/[-/]+/g, ' ')}`),
    )
    if (target < 0) return plan
    const form = home.sections[placing[0]].uses.find(isForm) as string
    const page = screens[target]
    const roomy = page.sections.flatMap((section, index) => (section.uses.length < AI_BUILD_PLAN_LIMITS.uses ? [index] : []))
    const at =
      roomy.find((index) => FORM_SECTION_NAME.test(page.sections[index].name)) ??
      roomy.find((index) => index > 0 && REACH_SECTION_NAME.test(page.sections[index].name)) ??
      roomy.filter((index) => index > 0).at(-1) ??
      roomy.at(-1)
    if (at === undefined) return plan
    screens = screens.map((screen, index) =>
      index !== target
        ? screen
        : {
            ...screen,
            sections: screen.sections.map((section, sectionIndex) =>
              sectionIndex === at ? { ...section, uses: [...section.uses, form] } : section,
            ),
          },
    )
  }
  const lastIndex = home.sections.length - 1
  return {
    ...plan,
    screens: screens.map((screen, index) =>
      index !== homeIndex
        ? screen
        : {
            ...screen,
            sections: screen.sections.map((section, sectionIndex) => {
              if (!placing.includes(sectionIndex) && !(FORM_SECTION_NAME.test(section.name) && !signup(section.name))) return section
              const uses = section.uses.filter((ref) => !isForm(ref))
              const name = FORM_SECTION_NAME.test(section.name) ? homeSectionWithoutForm(section.name, sectionIndex === lastIndex) : section.name
              return { ...section, name, uses }
            }),
          },
    ),
  }
}

/** The forms a section that collects answers can place, as the re-ask names them. */
function planFormChoicesText(plan: AiBuildPlan, inventory: AiSiteInventory | null): string {
  const choices = planFormChoices(plan, inventory)
  if (!choices.length) return 'Plan one in create as a form, and put new:<its name> in the section\'s uses.'
  return `Put one of these in the section's uses: ${choices
    .map((choice) => (choice.created ? choice.ref : `${choice.ref} (${choice.name})`))
    .join(', ')}.`
}

/**
 * Rule 2 (plan): every screen declares a layout, no section is a copy of a
 * layout region, and no section places a layout, which frames a whole screen
 * (AGL-3040). A site with no layout, where this job may not create one
 * (AGL-3030), has nothing to declare: its screens name none, and a screen
 * that names none is not refused there. A screen whose layout is a `new:`
 * reference the plan never creates is refused here, and only here.
 */
export function detectPlanLayoutRegions(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const violations: AiDoctrineViolation[] = []
  const mayCreateLayout = !capabilities || capabilities.create.layout.allowed
  const noLayoutToName = !mayCreateLayout && !(inventory?.layouts.length ?? 0)
  const unlaid = plan.screens
    .map((screen, index) => ({ screen, index }))
    .filter(
      ({ screen }) =>
        refKind(screen.layout, plan, kinds) !== 'layout' &&
        !(noLayoutToName && screen.layout === null),
    )
  if (unlaid.length) {
    violations.push({
      rule: 2,
      code: 'plan-screen-without-layout',
      message: noLayoutToName
        ? 'A page names a layout the site does not have, and this job may not create one. Leave the layout empty.'
        : mayCreateLayout
          ? "A page names no layout the site has or the plan creates. Put every page in the site's layout, or plan one."
          : 'A page names no layout the site has, and this job may not create one. Put every page in a layout the site has.',
      paths: unlaid.map(({ index }) => `screens[${index}].layout`),
    })
  }
  const regions = sectionPaths(plan).filter(({ section }) =>
    LAYOUT_REGION_NAME.test(section.name),
  )
  if (regions.length) {
    violations.push({
      rule: 2,
      code: 'plan-layout-region-section',
      message:
        'A page plans its own header, navigation or footer. Those live in the layout; take the section off the page.',
      paths: regions.map((entry) => entry.path),
    })
  }
  const placed = placementsOf(plan, kinds, 'layout')
  if (placed.length) {
    violations.push({
      rule: 2,
      code: 'plan-layout-in-section',
      message:
        "A section places a layout. A layout frames a whole page and is never placed inside one: name it as the page's layout, and take it out of the section's uses.",
      paths: placed,
    })
  }
  return violations
}

/**
 * Rule 3 (plan): a section that collects answers places a saved form — one
 * the site has, or one the plan creates on the Forms page. Where neither is
 * possible (the site has no form and this job may create none), the page
 * places no form, and a section named for one is not refused: there is
 * nothing it could place (AGL-3596). It is never drawn inline instead.
 */
export function detectPlanInlineForms(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  if (!aiPlanCanPlaceForm(inventory, capabilities)) return []
  const kinds = inventoryKinds(inventory)
  const unbound = sectionPaths(plan).filter(
    ({ section }) =>
      FORM_SECTION_NAME.test(section.name) &&
      !section.uses.some((ref) => refKind(ref, plan, kinds) === 'form'),
  )
  return unbound.length
    ? [
        {
          rule: 3,
          code: 'plan-form-not-placed',
          message:
            'A section collects answers without a form. Reuse a form from the Forms page, or plan one there, and place it by id.',
          detail: planFormChoicesText(plan, inventory),
          paths: unbound.map((entry) => entry.path),
        },
      ]
    : []
}

/** Pages sharing one shape this many times are a template applied. */
export const AI_SIMILAR_PAGES_MIN = 3

/**
 * Rule 4 (plan): three or more screens with the same sections share one
 * template, and a template is what a screen applies, never what one of its
 * sections places (AGL-3040).
 *
 * A record-bound screen (AGL-3475) is the other answer: one page that the
 * data plugin serves once per record of a dataset. It stands for its pages
 * rather than copying them, so it joins no group, and it is held to naming a
 * dataset the site has or the plan creates, and a base no other record page
 * of the plan takes — the save route refuses a second template of one
 * dataset or one base, so a plan that promises either promises a binding the
 * member cannot save.
 */
export function detectUntemplatedSimilarPages(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null = null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const groups = new Map<string, number[]>()
  plan.screens.forEach((screen, index) => {
    if (screen.record || screen.sections.length < 2) return
    const signature = screen.sections
      .map((section) => nameTokens(section.name).join(' '))
      .join('|')
    groups.set(signature, [...(groups.get(signature) ?? []), index])
  })
  const violations: AiDoctrineViolation[] = []
  for (const indexes of groups.values()) {
    if (indexes.length < AI_SIMILAR_PAGES_MIN) continue
    const templates = new Set(indexes.map((index) => plan.screens[index].template))
    if (templates.size === 1 && !templates.has(null)) continue
    violations.push({
      rule: 4,
      code: 'plan-similar-pages',
      message: `${indexes.length} pages share one shape. Plan one template and apply it ${indexes.length} times with each page's copy, or bind it to a collection; when the pages are records of a dataset, plan one page bound to it by "record" instead.`,
      paths: indexes.map((index) => `screens[${index}].template`),
    })
  }
  const bound = plan.screens
    .map((screen, index) => ({ record: screen.record, index }))
    .filter((entry): entry is { record: AiBuildPlanRecord; index: number } => Boolean(entry.record))
  const unknown = bound.filter(({ record }) => refKind(record.dataset, plan, kinds) !== 'dataset')
  if (unknown.length) {
    violations.push({
      rule: 4,
      code: 'plan-record-dataset',
      message:
        'A record page names no dataset the site has or the plan creates. Name one from the site inventory, or plan the dataset and name it as new:<name>.',
      paths: unknown.map(({ index }) => `screens[${index}].record.dataset`),
    })
  }
  const shared = bound.filter(({ record, index }) =>
    bound.some(
      (other) =>
        other.index !== index &&
        (other.record.base === record.base || other.record.dataset === record.dataset),
    ),
  )
  if (shared.length) {
    violations.push({
      rule: 4,
      code: 'plan-record-shared',
      message:
        'Two record pages share a dataset or a base. A dataset has one record template on a site, and each base serves one: keep one page, or give each its own dataset and base.',
      paths: shared.map(({ index }) => `screens[${index}].record`),
    })
  }
  const placed = placementsOf(plan, kinds, 'template')
  if (placed.length) {
    violations.push({
      rule: 4,
      code: 'plan-template-in-section',
      message:
        "A section places a template. A template is applied to a whole page and is never placed inside one: take it out of the section's uses, and name it as the page's template only when the whole page is built from it.",
      paths: placed,
    })
  }
  return violations
}

/** Rule 5 (plan): a color value belongs only in a theme change. */
export function detectPlanLiteralColors(plan: AiBuildPlan): AiDoctrineViolation[] {
  const paths: string[] = []
  plan.create.forEach((entry, index) => {
    if (entry.kind === 'theme-change') return
    if (proseHasLiteralColor(entry.why) || entry.fields.some(proseHasLiteralColor)) {
      paths.push(`create[${index}]`)
    }
  })
  for (const { section, path } of sectionPaths(plan)) {
    if (proseHasLiteralColor(section.name)) paths.push(path)
  }
  return paths.length
    ? [
        {
          rule: 5,
          code: 'plan-literal-color',
          message:
            'The plan writes a color by value outside a theme change. Name theme tokens, and plan a theme change for a color the theme lacks.',
          paths,
        },
      ]
    : []
}

const REUSE_BEFORE_CREATE_KINDS: ReadonlySet<AiBuildPlanCreateKind> = new Set([
  'component',
  'layout',
  'form',
  'dataset',
])

/** Rule 7 (plan): reuse names real records, and a creation is an exception that says why. */
export function detectCreateBeforeReuse(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const violations: AiDoctrineViolation[] = []
  const unknown = plan.reuse
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.kind !== 'theme' && kinds.get(entry.id) !== entry.kind)
  if (unknown.length) {
    violations.push({
      rule: 7,
      code: 'plan-reuse-unknown',
      message:
        'The plan reuses something the site does not have. Reuse only what the site inventory lists.',
      paths: unknown.map(({ index }) => `reuse[${index}]`),
    })
  }
  const unexplained = plan.create
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !entry.why.trim())
  if (unexplained.length) {
    violations.push({
      rule: 7,
      code: 'plan-create-without-why',
      message: 'The plan creates something without saying why nothing the site has will do.',
      paths: unexplained.map(({ index }) => `create[${index}].why`),
    })
  }
  const rows: Record<string, Array<{ id: string; name: string }>> = {
    component: inventory?.components ?? [],
    layout: inventory?.layouts ?? [],
    form: inventory?.forms ?? [],
    dataset: inventory?.datasets ?? [],
  }
  plan.create.forEach((entry, index) => {
    if (!REUSE_BEFORE_CREATE_KINDS.has(entry.kind) || entry.duplicateOf) return
    // A site start's dataset whose records are another site's is made again,
    // never reused (AGL-3912), so a creation of its name is not a duplicate.
    const existing = rows[entry.kind].find(
      (row) => aiNamesMatch(row.name, entry.name) && !(row as { foreign?: boolean }).foreign,
    )
    if (!existing) return
    violations.push({
      rule: 7,
      code: 'plan-duplicates-existing',
      message: `The site already has a ${entry.kind} named "${existing.name}". Reuse it, or propose extending it, instead of creating "${entry.name}".`,
      paths: [`create[${index}]`],
    })
  })
  return violations
}

/**
 * Rule 7 (plan): a plan creates only what the request says this job may
 * create on this site (AGL-3030) — what the workspace's plan includes, what
 * the site has room for, and what the job builds itself. One violation a
 * creation, each saying why and what to do instead.
 */
export function detectPlanUncreatable(
  plan: AiBuildPlan,
  capabilities: AiPlanCapabilities | null,
): AiDoctrineViolation[] {
  if (!capabilities) return []
  return aiPlanUncreatable(plan, capabilities).map((entry) => ({
    rule: 7,
    code: 'plan-create-not-allowed',
    message: entry.message,
    paths: [entry.path],
  }))
}

/**
 * What a section most likely meant by a creation it places and the plan never
 * declares, so the refusal can name the way out: a form where the reference
 * or its section reads as one and the section places no form yet, otherwise
 * a component. Only the message reads it; the reference is refused whatever
 * it was meant to be.
 */
function undeclaredPlacementKind(
  name: string,
  section: AiBuildPlanSection,
  plan: AiBuildPlan,
  kinds: Map<string, RecordKind>,
): 'form' | 'component' {
  if (readsAsForm(name)) return 'form'
  const placesForm = section.uses.some((ref) => refKind(ref, plan, kinds) === 'form')
  return FORM_SECTION_NAME.test(section.name) && !placesForm ? 'form' : 'component'
}

/** A creation's name in words: `contactForm` → "contact Form", so `\\bform\\b` can read it. */
function nameInWords(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim()
}

/** Whether a creation's name, camelCase or not, names a form. */
function readsAsForm(name: string): boolean {
  return FORM_SECTION_NAME.test(nameInWords(name))
}

const NEWSLETTER_NAME = /\bnewsletter\b|\bsubscribe\b|\bsign[- ]?up\b/i

/**
 * A section that places a creation the plan never declares is settled
 * before the rules read the plan, where it has one answer (AGL-3845). The
 * live candle-shop start of 2026-10-16 placed `new:contactForm` in its
 * "Care, shipping and contact" section on both answers and stopped needing
 * input: the camelCase name read as a component, which a site start may not
 * make, and the refusal itself said to take it out.
 *
 * - A name that reads as a form, where this job may make one more form, is
 *   declared as one: a newsletter's takes an email, any other the contact
 *   form's fields, named in words ("Contact form") with the reference
 *   pointed at it.
 * - Anything else this job could not make one more of is taken out of the
 *   section's uses, and the section is drawn on the page — unless the
 *   section itself is the form ("consultation request form"): without it
 *   the section has no purpose, and what to put there instead is the
 *   rule's to ask.
 * - A component the job could declare is left for the rule to ask about:
 *   what it should be has more than one answer.
 */
export function aiSettlePlanUndeclaredUses(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiBuildPlan {
  if (!capabilities) return plan
  const kinds = inventoryKinds(inventory)
  let next = plan
  const repoint = new Map<string, string>()
  const drop = new Set<string>()
  for (const ref of aiPlanUndeclaredRefs(plan)) {
    if (ref.field !== 'uses') continue
    const key = ref.name.toLowerCase()
    if (repoint.has(key) || drop.has(ref.path)) continue
    const section = plan.screens[ref.screenIndex].sections[ref.sectionIndex]
    const kind = undeclaredPlacementKind(ref.name, section, next, kinds)
    if (kind === 'form' && readsAsForm(ref.name) && !aiPlanUncreatableKind(next, 'form', capabilities)) {
      const words = nameInWords(ref.name).toLowerCase()
      const name = `${words.charAt(0).toUpperCase()}${words.slice(1)}`
      repoint.set(key, `new:${name}`)
      if (!aiPlanCreateFor(next, `new:${name}`)) {
        next = {
          ...next,
          create: [
            ...next.create,
            {
              kind: 'form',
              name,
              why: AI_PLAN_SETTLED_FORM.why,
              duplicateOf: null,
              fields: NEWSLETTER_NAME.test(words) ? ['email'] : [...AI_PLAN_SETTLED_FORM.fields],
            },
          ],
        }
      }
    } else if (!FORM_SECTION_NAME.test(section.name) && aiPlanUncreatableKind(next, kind, capabilities)) {
      drop.add(ref.path)
    }
  }
  if (!repoint.size && !drop.size) return plan
  const undeclaredName = (ref: string) =>
    isAiPlanNewRef(ref) && !aiPlanCreateFor(plan, ref) && !aiPlanItemFor(plan, ref)
      ? ref.slice('new:'.length).trim().toLowerCase()
      : null
  return {
    ...next,
    screens: next.screens.map((screen, screenIndex) => ({
      ...screen,
      sections: screen.sections.map((section, sectionIndex) => {
        const uses = section.uses.flatMap((ref, useIndex) => {
          if (drop.has(`screens[${screenIndex}].sections[${sectionIndex}].uses[${useIndex}]`)) return []
          const name = undeclaredName(ref)
          return [name !== null ? (repoint.get(name) ?? ref) : ref]
        })
        return uses.length === section.uses.length && uses.every((ref, index) => ref === section.uses[index])
          ? section
          : { ...section, uses }
      }),
    })),
  }
}

/**
 * Rule 7 (plan): what a plan places, it reuses or it creates (AGL-3040). The
 * doctrine has a plan refer to what it creates as new:<name>, so a reference
 * that names no entry of the create list is a creation nothing builds. A page
 * kept with one stops at its first pass, sending the member to make that
 * creation by hand, which a workspace that cannot make it never can. Each is
 * refused with the one re-ask, once a name however often it is placed, and
 * says what to do on THIS workspace: declare the creation where the job may
 * make one more of that kind, and otherwise build the page without it, drawn
 * on the page or placed from what the site has. A screen's layout is rule
 * 2's (`plan-screen-without-layout`), and is not reported twice.
 */
export function detectPlanUndeclaredCreations(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const byName = new Map<string, AiPlanUndeclaredRef[]>()
  for (const ref of aiPlanUndeclaredRefs(plan)) {
    if (ref.field === 'layout') continue
    const key = ref.name.toLowerCase()
    byName.set(key, [...(byName.get(key) ?? []), ref])
  }
  return [...byName.values()].map((refs): AiDoctrineViolation => {
    const [first] = refs
    const screen = plan.screens[first.screenIndex]
    const section = first.field === 'uses' ? screen.sections[first.sectionIndex] : null
    const kind: AiBuildPlanCreateKind = section
      ? undeclaredPlacementKind(first.name, section, plan, kinds)
      : 'template'
    const refused = capabilities ? aiPlanUncreatableKind(plan, kind, capabilities) : null
    const where = section
      ? `${section.name ? `The "${section.name}" section` : 'A section'} places a creation named "${first.name}", but the plan never creates it`
      : `${screen.title ? `The page "${screen.title}"` : 'A page'} applies a template named "${first.name}", but the plan never creates it`
    let message: string
    if (!refused) {
      const otherwise = section
        ? `place ${aiCreationNoun(kind)} the site already has by its id`
        : "leave the page's template empty"
      message = `${where}. Declare it in create as ${aiCreationNoun(kind)}, with why nothing the site has will do, or ${otherwise}.`
    } else if (section) {
      message = `${where}, and ${refused.reason}. ${refused.instead} Take it out of the section's uses.`
    } else {
      message = `${where}, and ${refused.reason}. Leave the page's template empty, or apply a template the site already has.`
    }
    return { rule: 7, code: 'plan-creation-undeclared', message, paths: refs.map((ref) => ref.path) }
  })
}

/**
 * Rule 8 (plan): long lists are bound, and a list the site already holds is
 * bound to it. Where this job may not create a dataset (AGL-3030), the way
 * out the refusal names is a shorter list rather than a dataset it would
 * only refuse next.
 */
export function detectPlanTypedData(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const violations: AiDoctrineViolation[] = []
  const data = [...(inventory?.datasets ?? []), ...(inventory?.collections ?? [])]
  const typed: string[] = []
  const unbound: Array<{ path: string; name: string }> = []
  for (const { section, path } of sectionPaths(plan)) {
    const bindsData = section.uses.some((ref) =>
      ['dataset', 'collection'].includes(String(refKind(ref, plan, kinds))),
    )
    if (bindsData) continue
    if (section.items >= AI_TYPED_LIST_MIN_ITEMS) typed.push(path)
    // A form section COLLECTS what its dataset holds; it never copies it
    // (AGL-3864). A workspace whose other site made a "Consultation
    // requests" dataset refused a new law firm's "Consultation requests" form.
    const collects =
      FORM_SECTION_NAME.test(section.name) || section.uses.some((ref) => refKind(ref, plan, kinds) === 'form')
    if (collects) continue
    const match = data.find((row) => aiNamesMatch(row.name, section.name))
    if (match) unbound.push({ path, name: match.name })
  }
  if (typed.length) {
    violations.push({
      rule: 8,
      code: 'plan-typed-list',
      message:
        capabilities && !capabilities.create.dataset.allowed
          ? `A section plans a long list of typed-out items. Bind it to a dataset or collection the site has, or plan fewer than ${AI_TYPED_LIST_MIN_ITEMS} items.`
          : 'A section plans a long list of typed-out items. Bind it to a dataset or collection, or plan a dataset for data the site does not have yet.',
      paths: typed,
    })
  }
  if (unbound.length) {
    violations.push({
      rule: 8,
      code: 'plan-existing-data-unbound',
      message: `The site already holds "${unbound[0].name}" as data. Bind the section to it instead of copying it into the page.`,
      paths: unbound.map((entry) => entry.path),
    })
  }
  return violations
}

const SLUG = /^\/?[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*\/?$|^\/$/
export const AI_SEO_TITLE_MAX = 70
export const AI_SEO_DESCRIPTION_MAX = 170

function slugKey(slug: string): string {
  return slug.trim().toLowerCase().replace(/^\/+|\/+$/g, '')
}

/** Rule 10 (plan): every screen has a free, well-formed slug, an SEO title and description. */
export function detectMissingNavAndSeo(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
): AiDoctrineViolation[] {
  const violations: AiDoctrineViolation[] = []
  // The starter home a planned home page replaces (AGL-3594) keeps no
  // address from the plan: publishing the page planned at `/` retires it.
  const taken = new Map(
    (inventory?.screens ?? [])
      .filter((screen) => !screen.replaceable)
      .map((screen) => [slugKey(screen.slug), screen.name]),
  )
  const clashes = new Set<string>()
  const seen = new Set<string>()
  const badSlugs: string[] = []
  const collisions: string[] = []
  const seo: string[] = []
  plan.screens.forEach((screen, index) => {
    const key = slugKey(screen.slug)
    if (!screen.slug.trim() || !SLUG.test(screen.slug.trim())) {
      badSlugs.push(`screens[${index}].slug`)
    } else if (seen.has(key) || taken.has(key)) {
      collisions.push(`screens[${index}].slug`)
      clashes.add(`/${key}`)
    }
    seen.add(key)
    if (!screen.seoTitle || screen.seoTitle.length > AI_SEO_TITLE_MAX) {
      seo.push(`screens[${index}].seoTitle`)
    }
    if (!screen.seoDescription || screen.seoDescription.length > AI_SEO_DESCRIPTION_MAX) {
      seo.push(`screens[${index}].seoDescription`)
    }
  })
  if (badSlugs.length) {
    violations.push({
      rule: 10,
      code: 'plan-slug',
      message:
        'A page has no usable address. Give each one a slug of lowercase words joined by hyphens.',
      paths: badSlugs,
    })
  }
  if (collisions.length) {
    violations.push({
      rule: 10,
      code: 'plan-slug-taken',
      // Names the addresses, so the one re-ask can move the page off them.
      message: `A page reuses an address the site or the plan already uses (${[...clashes].join(', ')}). Give each page its own slug.`,
      paths: collisions,
    })
  }
  if (seo.length) {
    violations.push({
      rule: 10,
      code: 'plan-seo',
      message: `A page is missing its search title or description, or runs past ${AI_SEO_TITLE_MAX} and ${AI_SEO_DESCRIPTION_MAX} characters. Write both for every page.`,
      paths: seo,
    })
  }
  return violations
}

/** A letter, digit or joiner inside a word: the next character after a cut that splits one. */
const MID_WORD = /[\p{L}\p{M}\p{N}&'’-]/u

/**
 * A listing value past `max` cut at a word (`aiClipAtWord`), or `null` when
 * the cut is not one a person would have written: it splits a word, or keeps
 * less than half of `max`, which says more about the answer than its length.
 */
function settledListing(value: string, max: number, language: string | undefined): string | null {
  const text = value.trim()
  const clipped = aiClipAtWord(text, max, language)
  if (clipped.length < Math.ceil(max / 2)) return null
  return MID_WORD.test(text.charAt(clipped.length)) ? null : clipped
}

/**
 * A page's search title or description a few words past its length is cut
 * at a word in code, before the rules read the plan (AGL-3837), rather than
 * re-asked: rule 10's `plan-seo` has one answer for it, "shorter", and a
 * model asked again for a shorter line misses by as little as it did the
 * first time. The live Free travel-blog start of 2026-10-15 wrote a home
 * description of 173 characters against 170 on both answers and stopped.
 *
 * The cut is the one the page step stores a listing with (`aiClipAtWord`):
 * at the last whole word inside `AI_SEO_TITLE_MAX` or
 * `AI_SEO_DESCRIPTION_MAX`, without a joining mark (" |", ",", ":", "–") or a
 * word that leaves the line unfinished (`aiDanglingWord`, in the plan's
 * language) at its end. A missing or empty value, and one whose cut would
 * split a word or keep under half the length, are left for the rule to
 * re-ask.
 */
export function aiSettlePlanSeo(plan: AiBuildPlan): AiBuildPlan {
  let changed = false
  const screens = plan.screens.map((screen) => {
    const title =
      typeof screen.seoTitle === 'string' && screen.seoTitle.trim().length > AI_SEO_TITLE_MAX
        ? settledListing(screen.seoTitle, AI_SEO_TITLE_MAX, plan.language)
        : null
    const description =
      typeof screen.seoDescription === 'string' && screen.seoDescription.trim().length > AI_SEO_DESCRIPTION_MAX
        ? settledListing(screen.seoDescription, AI_SEO_DESCRIPTION_MAX, plan.language)
        : null
    if (title === null && description === null) return screen
    changed = true
    return {
      ...screen,
      ...(title === null ? {} : { seoTitle: title }),
      ...(description === null ? {} : { seoDescription: description }),
    }
  })
  return changed ? { ...plan, screens } : plan
}

/** Every piece of copy a plan carries, with its path. */
export function aiPlanCopy(plan: AiBuildPlan): AiCopySample[] {
  const samples: AiCopySample[] = []
  plan.screens.forEach((screen, index) => {
    samples.push({ at: `screens[${index}].title`, text: screen.title })
    samples.push({ at: `screens[${index}].seoTitle`, text: screen.seoTitle })
    samples.push({ at: `screens[${index}].seoDescription`, text: screen.seoDescription })
  })
  plan.create.forEach((entry, index) => {
    samples.push({ at: `create[${index}].name`, text: entry.name })
  })
  return samples
}

/** Rule 15 (plan): a screen or template like one the site has starts as its duplicate. */
export function detectMissedDuplicate(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
): AiDoctrineViolation[] {
  const kinds = inventoryKinds(inventory)
  const violations: AiDoctrineViolation[] = []
  const unresolved: string[] = []
  plan.screens.forEach((screen, index) => {
    if (screen.duplicateOf) {
      if (kinds.get(screen.duplicateOf) !== 'screen') {
        unresolved.push(`screens[${index}].duplicateOf`)
      }
      return
    }
    // A starter home is replaced, not duplicated (AGL-3594).
    const nearest = (inventory?.screens ?? []).find(
      (existing) =>
        !existing.template && !existing.replaceable && aiNamesMatch(existing.name, screen.title),
    )
    if (nearest) {
      violations.push({
        rule: 15,
        code: 'plan-missed-duplicate',
        message: `The site already has "${nearest.name}". Start the new page from a duplicate of it, which keeps its bindings and SEO, and edit that.`,
        paths: [`screens[${index}].duplicateOf`],
      })
    }
  })
  plan.create.forEach((entry, index) => {
    if (entry.duplicateOf) {
      const kind = kinds.get(entry.duplicateOf)
      if (!kind || (kind !== entry.kind && !(entry.kind === 'template' && kind === 'screen'))) {
        unresolved.push(`create[${index}].duplicateOf`)
      }
      return
    }
    if (entry.kind !== 'template') return
    const nearest = (inventory?.templates ?? []).find((existing) =>
      aiNamesMatch(existing.name, entry.name),
    )
    if (nearest) {
      violations.push({
        rule: 15,
        code: 'plan-missed-duplicate',
        message: `The site already has the "${nearest.name}" template. Start from a duplicate of it and edit that.`,
        paths: [`create[${index}].duplicateOf`],
      })
    }
  })
  if (unresolved.length) {
    violations.push({
      rule: 15,
      code: 'plan-duplicate-unknown',
      message:
        'The plan duplicates something the site does not have. Duplicate only what the site inventory lists.',
      paths: unresolved,
    })
  }
  return violations
}

/** What each exchange of a Free page job comes to at its worst, in credits. */
export interface AiFreePageWorstCase {
  /** The page plan. */
  plan: number
  /** The one layout a Free plan includes, built first on a site with none (AGL-3031). */
  layout: number
  /** The first section pass, which writes the cached prefix. */
  firstSection: number
  /** Each later section pass, which reads it. */
  laterSection: number
  /** A page's listing. */
  listing: number
}

/**
 * The Free taste's wall at its worst (AGL-3030, AGL-3070): each exchange of a
 * Free page job in credits, every answer at its ceiling, as
 * `jobs/ai-job-free-page.spec.ts` derives them from the page plan and the
 * layout generation measured live and the requests as they stand. The spec
 * fails when a figure it derives moves and this does not, so the section cap
 * below cannot drift from the proof.
 */
export const AI_FREE_PAGE_WORST_CASE_CREDITS: Readonly<AiFreePageWorstCase> = {
  plan: 83,
  layout: 64,
  // 44 until AGL-4092, whose rule 14 every section pass's cached prefix carries.
  firstSection: 45,
  laterSection: 20,
  // A page's listing, on the fast tier at the platform's markup since
  // AGL-3781 (3 credits at Claude Haiku 4.5's cost before).
  listing: 1,
}

/**
 * The most sections a Free job fits in `FREE_AI_TASTE_CREDITS_PER_MONTH` at
 * its worst: the plan, the layouts it builds first, a listing for each page
 * and the first section's pass, then as many later passes as the rest pays
 * for; none when that is already past the wall. A component or a form is never
 * a Free creation, since rule 7 refuses both on a workspace that keeps no
 * reusable components, so the wall's proof measures neither.
 */
export function aiFreePageSectionsWithin(
  creations: { layouts: number; pages?: number },
  credits: Readonly<AiFreePageWorstCase> = AI_FREE_PAGE_WORST_CASE_CREDITS,
): number {
  const before =
    credits.plan + creations.layouts * credits.layout + (creations.pages ?? 1) * credits.listing + credits.firstSection
  if (before > FREE_AI_TASTE_CREDITS_PER_MONTH) return 0
  return 1 + Math.floor((FREE_AI_TASTE_CREDITS_PER_MONTH - before) / credits.laterSection)
}

/**
 * The layouts a Free plan's job builds before its sections: the ones it
 * creates that the workspace may make, and on a site with no layout where it
 * may make one, the one rule 2 asks the plan to create.
 */
function freePlanLayouts(plan: AiBuildPlan, inventory: AiSiteInventory | null, capabilities: AiPlanCapabilities): number {
  const refused = aiPlanUncreatable(plan, capabilities).filter((entry) => entry.kind === 'layout').length
  const creates = plan.create.filter((entry) => entry.kind === 'layout').length - refused
  const needs = !(inventory?.layouts.length ?? 0) && capabilities.create.layout.allowed ? 1 : 0
  return Math.max(creates, needs)
}

/** What the Free wall holds a plan to: its sections, the sections it fits, and the home's fewest. */
interface AiFreePlanWall {
  /** The sections the plan asks for, across its pages. */
  asked: number
  /** The sections the wall fits beside what the job builds first. */
  fits: number
  layouts: number
  pages: number
  /** A site start's page cap (AGL-3594); undefined on a page job. */
  sitePages: number | undefined
  /** Whether a site start plans more pages than its cap, which the wall refuses before it counts sections. */
  overPages: boolean
  /** The fewest sections a site start's home at / keeps on this wall (AGL-3660); 0 where it keeps no minimum. */
  homeMin: number
}

/** The Free wall a plan is held to, or null where the job is not on the Free taste. */
function freePlanWall(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null,
): AiFreePlanWall | null {
  if (!capabilities?.freeTaste) return null
  const asked = plan.screens.reduce((sum, screen) => sum + screen.sections.length, 0)
  const layouts = freePlanLayouts(plan, inventory, capabilities)
  const pages = Math.max(plan.screens.length, 1)
  // A Free site scaffold (AGL-3594) is held to its page cap first, and then to
  // what a SITE plan's worst case leaves for sections, with room for a retry.
  const sitePages = capabilities.freeSitePages
  const overPages = sitePages !== undefined && plan.screens.length > sitePages
  // A site start's saved form is a step of its own (AGL-3596), counted on the wall since AGL-3660.
  const forms =
    plan.create.filter((entry) => entry.kind === 'form').length -
    aiPlanUncreatable(plan, capabilities).filter((entry) => entry.kind === 'form').length
  const fits =
    sitePages !== undefined
      ? aiFreeSiteSectionsWithin(
          { layouts, pages, forms: Math.max(0, forms), posts: capabilities.freeSitePosts ?? 0 },
          FREE_AI_TASTE_CREDITS_PER_MONTH,
        )
      : aiFreePageSectionsWithin({ layouts, pages })
  // A site start's home keeps its full five (AGL-3660): told only "plan at
  // most 8", the live yoga start of 2026-10-08 cut a home of 6 to 4 and kept
  // its other page, so the redo names where the sections come from.
  const homeMin =
    sitePages !== undefined && plan.screens.some(aiSitePlanIsHome)
      ? aiSiteHomeMinSections({ pages, across: fits })
      : 0
  return { asked, fits, layouts, pages, sitePages, overPages, homeMin }
}

/** A section through which a visitor reaches the owner: contact, a visit, a booking. */
const REACH_SECTION_NAME =
  /\b(?:contact|get in touch|visit(?: us)?|find us|locations?|hours|book(?:ing)?|reserve|reservations?)\b/i

/** A section that asks a visitor to act: a call to action, "Start your practice", "Get started". */
const CALL_TO_ACTION_NAME =
  /\b(?:call to action|cta|get started|start (?:your|a|here|now|today)|join (?:us|now|today|the)|ready to)\b/i

/**
 * Whether the Free wall's trim keeps a section of a page while the plan has
 * any other to take (AGL-3737, AGL-3969): the page's opening, any section
 * that places something (a dataset it lists, a form, a component — dropping
 * it would leave a creation unplaced), one that
 * collects answers, says how to reach the owner or asks a visitor to act
 * (AGL-3899: a home's call to action is its way to the form), and a storefront's
 * listing parts — the bestsellers, the collections, the sign-up, and a Shop
 * page's product grid.
 */
function freeWallKeeps(screen: AiBuildPlan['screens'][number], index: number): boolean {
  const section = screen.sections[index]
  if (index === 0 || section.uses.length > 0) return true
  if (FORM_SECTION_NAME.test(section.name) || REACH_SECTION_NAME.test(section.name)) return true
  // A call to action is how a home with no form reaches the page that has it (AGL-3899).
  if (CALL_TO_ACTION_NAME.test(section.name)) return true
  if (
    aiStorefrontSays('featured', section.name) ||
    aiStorefrontSays('collections', section.name) ||
    aiStorefrontSays('signup', section.name)
  ) {
    return true
  }
  return aiLayoutIsShopPage(screen) && aiLayoutShopGridSection(screen.sections) === index
}

/**
 * A Free plan past the wall is trimmed to the wall before the rules read the
 * plan (AGL-3737, AGL-3969), rather than re-asked: a plan over its budget is
 * the model's mistake, never the member's, and which sections go has one
 * answer. The live candle-shop start of 2026-10-12 asked for a home of 7 and
 * a second page of 2 against a wall of 8, three answers running, and stopped
 * needing input; the Free candle shop of the beta.265 eval asked for 11, and
 * its re-ask still for more than 8, and was refused (AGL-3969).
 *
 * One section goes at a time, exactly as many as the plan is over, so the
 * plan keeps the whole budget. Each goes from the lowest tier any page still
 * has: first a section `freeWallKeeps` does not hold; then one it holds only
 * by its name (a contact, a call to action, a storefront's sign-up); last one
 * that places something every use of which another section still places, so
 * no creation is left unplaced. Within a tier it is the last such section of
 * the page furthest past its share: the home at / past its fewest
 * (`aiSiteHomeMinSections`, five on a site start whose wall pays for a full
 * home), any other page past two; on a tie, the longer page, then the home.
 * No home goes under its fewest, no page under one section, and no page loses
 * its opening or a Shop page its product grid. The shares are what a site
 * start is told to plan (a home of five or six, the other page two or three):
 * the candle shop's 7 + 2 becomes 6 + 2, never 7 + 1, and the recorded yoga
 * answer's 6 + 4 becomes 5 + 3, the shape its own redo chose.
 *
 * A site start past its page cap and a plan with a list split into sections
 * are returned unchanged, for their re-ask; so is the rare plan whose every
 * section past the wall is one no tier may take.
 */
export function aiSettlePlanFreeWall(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null = null,
): AiBuildPlan {
  const wall = freePlanWall(plan, inventory, capabilities)
  if (!wall || wall.overPages) return plan
  const over = wall.asked - wall.fits
  if (over <= 0) return plan
  // A list split into sections is joined by its re-ask, which frees the room;
  // a trim would cut one of its items and hide the split from the rule.
  if (detectPlanSplitLists(plan, inventory, capabilities).length) return plan
  const kept = plan.screens.map((screen) => screen.sections.map((section, index) => ({ section, index })))
  const home = plan.screens.findIndex(aiSitePlanIsHome)
  const floor = (screenIndex: number) => (screenIndex === home ? Math.max(wall.homeMin, 1) : 1)
  const target = (screenIndex: number) => (screenIndex === home ? Math.max(wall.homeMin, 1) : 2)
  // Whether another kept section places every use of this one.
  const placedElsewhere = (screenIndex: number, at: number) =>
    kept[screenIndex][at].section.uses.every((use) =>
      kept.some((entries, other) =>
        entries.some((entry, place) => (other !== screenIndex || place !== at) && entry.section.uses.includes(use)),
      ),
    )
  // Whether the trim may take a page's section on a tier: 0 one the page does
  // not hold, 1 one it holds by name only, 2 a placement another still makes.
  const takes = (screenIndex: number, at: number, tier: number) => {
    const screen = plan.screens[screenIndex]
    const { section, index } = kept[screenIndex][at]
    if (!freeWallKeeps(screen, index)) return true
    if (tier === 0 || (aiLayoutIsShopPage(screen) && aiLayoutShopGridSection(screen.sections) === index)) return false
    return section.uses.length === 0 || (tier === 2 && placedElsewhere(screenIndex, at))
  }
  // The last section of a page the trim may take on a tier, or -1.
  const last = (screenIndex: number, tier: number) => {
    const entries = kept[screenIndex]
    if (entries.length <= floor(screenIndex)) return -1
    for (let at = entries.length - 1; at > 0; at -= 1) {
      if (takes(screenIndex, at, tier)) return at
    }
    return -1
  }
  for (let left = over; left > 0; left -= 1) {
    let pick = -1
    let tier = -1
    while (pick === -1 && tier < 2) {
      tier += 1
      for (let index = 0; index < kept.length; index += 1) {
        if (last(index, tier) === -1) continue
        const room = kept[index].length - target(index)
        const best = pick === -1 ? null : kept[pick].length - target(pick)
        if (
          best === null ||
          room > best ||
          (room === best && (kept[index].length > kept[pick].length || (kept[index].length === kept[pick].length && index === home)))
        ) {
          pick = index
        }
      }
    }
    if (pick === -1) return plan
    kept[pick].splice(last(pick, tier), 1)
  }
  return {
    ...plan,
    screens: plan.screens.map((screen, index) =>
      kept[index].length === screen.sections.length
        ? screen
        : { ...screen, sections: kept[index].map((entry) => entry.section) },
    ),
  }
}

/**
 * The Free wall (plan): a plan asks for no more sections than the Free taste
 * pays for at its worst beside what the job builds first (AGL-3070). A live
 * Free plan asked for eight sections beside its layout, where the wall's worst
 * case pays for six, and fit only because every exchange ran under its
 * ceiling; one that does not runs out of credits with its page half built. The
 * cap only lowers what a plan may ask for, from the same figures the wall is
 * proven with, so no plan the proof admits is refused. It is no building rule,
 * so it names none.
 */
export function detectPlanOverFreeWall(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  capabilities: AiPlanCapabilities | null,
): AiDoctrineViolation[] {
  const wall = freePlanWall(plan, inventory, capabilities)
  if (!wall) return []
  const { asked, layouts, pages, sitePages, fits, homeMin } = wall
  if (sitePages !== undefined && wall.overPages) {
    return [
      {
        rule: null,
        code: 'plan-over-free-wall',
        message: `This plan builds ${plan.screens.length} pages, and a Free workspace's site start builds at most ${sitePages}. Plan the home page and the one page the brief most needs.`,
        paths: ['screens'],
      },
    ]
  }
  if (asked <= fits) return []
  const job = pages > 1 ? `a Free plan of ${pages} pages` : 'a Free page'
  const beside = layouts ? ` that creates ${layouts > 1 ? `${layouts} layouts` : 'its layout'}` : ''
  const keepHome = homeMin
    ? ` Keep the home page at / at ${homeMin} or more sections, and take the rest from the other ${pages > 2 ? 'pages' : 'page'}.`
    : ''
  // A site start's redo keeps the plan full (AGL-3660): the wall's sections
  // are its budget to use, and a redo told only "at most" cuts far under it.
  const redo =
    sitePages !== undefined && fits >= 2
      ? `Plan ${fits - 1} to ${fits}: the ${fits} are the budget to use, not a ceiling to stay under. Draw a list's repeated items in one section, and take out only the sections the brief needs least.`
      : `Plan at most ${fits}: draw a list's repeated items in one section, and leave out a section the brief does not ask for.`
  return [
    {
      rule: null,
      code: 'plan-over-free-wall',
      message: `This plan asks for ${asked} sections, and ${job}${beside} fits ${fits} in the ${FREE_AI_TASTE_CREDITS_PER_MONTH} AI credits a Free workspace has a month. ${redo}${keepHome}`,
      paths: plan.screens.map((_, index) => `screens[${index}].sections`),
    },
  ]
}

/**
 * The region a layout word names, read whole and then by its leading words:
 * a planner sometimes describes a region instead of naming it, "nav links to
 * Home" or "top bar with the logo", and the region is the first thing it says
 * (AGL-4284). `null` when neither reading names one.
 */
function aiLayoutRegionOfPhrase(word: string): AiLayoutRegion | null {
  const whole = aiLayoutRegionOf(word)
  if (whole) return whole
  const tokens = word
    .split(':')[0]
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
  if (tokens.length < 2) return null
  return aiLayoutRegionOf(tokens.slice(0, 2).join(' ')) ?? aiLayoutRegionOf(tokens[0])
}

/**
 * A layout the plan creates keeps only the regions it names, before rule 2
 * reads it (AGL-4284). Rule 2's own answer is "name them with one of those,
 * or leave them off the layout", and it has one reading per word: a word that
 * names a region, whole or by its leading words, becomes that region's name,
 * and a word that names none ("Contact links", "short line about the
 * service": the layout's CONTENT, not a region) is left off. A site start
 * refused for those words built nothing (job JAn3TeCaPg). A layout none of
 * whose words names a region is left as it is, for the rule's re-ask.
 */
export function aiSettlePlanLayoutRegionWords(plan: AiBuildPlan): AiBuildPlan {
  let changed = false
  const create = plan.create.map((entry) => {
    if (entry.kind !== 'layout' || entry.fields.every((field) => aiLayoutRegionOf(field))) return entry
    const regions: AiLayoutRegion[] = []
    for (const field of entry.fields) {
      const region = aiLayoutRegionOfPhrase(field)
      if (region && !regions.includes(region)) regions.push(region)
    }
    if (!regions.length) return entry
    changed = true
    return { ...entry, fields: regions }
  })
  return changed ? { ...plan, create } : plan
}

/**
 * Rule 2 (plan): a layout the plan creates lists the regions it has, and
 * every one is a region this platform builds (AGL-3024).
 *
 * A layout has no properties, so its `fields` are its REGIONS — the promise
 * the build is later held to. A word the vocabulary does not hold is refused
 * HERE, on the plan, where the re-ask costs a sentence: a promise nothing can
 * look for would otherwise reach the build as a commitment no check can
 * settle, and a build that cannot settle its own plan stops for a person
 * instead of reporting itself done.
 */
export function detectPlanUnreadableRegions(plan: AiBuildPlan): AiDoctrineViolation[] {
  const unreadable: Array<{ word: string; path: string }> = []
  plan.create.forEach((entry, index) => {
    if (entry.kind !== 'layout') return
    entry.fields.forEach((field, fieldIndex) => {
      if (!aiLayoutRegionOf(field)) {
        unreadable.push({ word: field, path: `create[${index}].fields[${fieldIndex}]` })
      }
    })
  })
  if (!unreadable.length) return []
  const one = unreadable.length === 1
  return [
    {
      rule: 2,
      code: 'plan-layout-region-unknown',
      message: `A layout lists ${unreadable
        .map((entry) => `"${entry.word}"`)
        .join(', ')} among its regions, and a layout is built out of ${AI_LAYOUT_REGION_NAMES.join(
        ', ',
      )}. Name ${one ? 'it' : 'them'} with one of those, or leave ${one ? 'it' : 'them'} off the layout.`,
      paths: unreadable.map((entry) => entry.path),
    },
  ]
}

/**
 * Rule 16 (plan): a third-party player is planned where it can play
 * (AGL-3433). A screen of the plan or a component it creates carries at most
 * its kind's budget. A template renders for every record it serves and a
 * layout around every page, so neither carries one, and a form, an email or a
 * dataset has nowhere to. A link the plan gives is one its host plays.
 */
export function detectPlanEmbeds(plan: AiBuildPlan): AiDoctrineViolation[] {
  const nowhere: string[] = []
  const elsewhere: Array<{ kind: AiBuildPlanCreateKind; path: string }> = []
  const wrongHost: string[] = []
  const placed = new Map<string, { label: string; kind: 'page' | 'component'; paths: string[] }>()
  ;(plan.embeds ?? []).forEach((embed, index) => {
    const path = `embeds[${index}]`
    if (embed.url !== null && aiEmbedHostOf(embed.url) !== embed.host) wrongHost.push(`${path}.url`)
    let target: { key: string; label: string; kind: 'page' | 'component' } | null = null
    if (isAiPlanNewRef(embed.where)) {
      const creation = aiPlanCreateFor(plan, embed.where)
      if (creation && creation.kind !== 'component') {
        elsewhere.push({ kind: creation.kind, path: `${path}.where` })
        return
      }
      if (creation) target = { key: embed.where.trim().toLowerCase(), label: creation.name, kind: 'component' }
    } else {
      const screen = plan.screens.find((row) => aiPlanSlugKey(row.slug) === aiPlanSlugKey(embed.where))
      if (screen) target = { key: aiPlanSlugKey(screen.slug), label: screen.slug, kind: 'page' }
    }
    if (!target) {
      nowhere.push(`${path}.where`)
      return
    }
    const entry = placed.get(target.key) ?? { label: target.label, kind: target.kind, paths: [] }
    entry.paths.push(path)
    placed.set(target.key, entry)
  })
  const violations: AiDoctrineViolation[] = []
  if (nowhere.length) {
    violations.push({
      rule: 16,
      code: 'plan-embed-nowhere',
      message:
        'A player is planned where the plan builds nothing. Name a screen of the plan by its slug, or new:<name> of a component it creates.',
      paths: nowhere,
    })
  }
  if (elsewhere.length) {
    const nouns = [...new Set(elsewhere.map((entry) => AI_BUILD_PLAN_CREATION_NOUNS[entry.kind].noun))]
    violations.push({
      rule: 16,
      code: 'plan-embed-refused',
      message: `Only a page or a component carries a third-party player, and this plan puts one on a ${nouns.join(
        ' and a ',
      )}. A template or a layout would load the player's code on every page it serves. Place it on a page or a component, or leave it off.`,
      paths: elsewhere.map((entry) => entry.path),
    })
  }
  for (const entry of placed.values()) {
    const limit = AI_OUTPUT_BUDGETS[entry.kind].embeds
    if (entry.paths.length <= limit) continue
    violations.push({
      rule: 16,
      code: 'plan-embed-over-budget',
      message: `${entry.label} is planned ${entry.paths.length} players, and a ${entry.kind} carries at most ${limit}. Keep the one the brief asks for most.`,
      paths: entry.paths,
    })
  }
  if (wrongHost.length) {
    violations.push({
      rule: 16,
      code: 'plan-embed-link-host',
      message: `A planned player's link is not a video link of its host, ${Object.values(
        AI_BUILD_PLAN_EMBED_HOST_NAMES,
      ).join(' or ')}. Give the brief's own link for that host, or null.`,
      paths: wrongHost,
    })
  }
  return violations
}

/** Text as two copies of one phrase compare: lowercase, no quotes, one space. */
function phraseKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”"‘’'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Rule 16 (plan, against the brief): a player is planned only where the brief
 * asks for one (AGL-3433). The plan quotes the brief's words, and those words
 * are found in the brief and ask for a video; a link it gives is one the brief
 * gives. The plan step holds this, being the one door that reads the brief
 * beside the plan.
 */
export function aiPlanEmbedBriefViolations(plan: AiBuildPlan, brief: string): AiDoctrineViolation[] {
  const said = phraseKey(brief)
  const given = new Set(
    (brief.match(/https:\/\/\S+/g) ?? [])
      .map((link) => aiEmbedVideoKey(link.replace(/[).,;!?]+$/, '')))
      .filter((key): key is string => key !== null),
  )
  const unasked: string[] = []
  const ungiven: string[] = []
  ;(plan.embeds ?? []).forEach((embed, index) => {
    const asked = phraseKey(embed.asked)
    if (!asked || !said.includes(asked) || !AI_PLAN_ASKS_FOR_VIDEO.test(asked)) {
      unasked.push(`embeds[${index}].asked`)
    }
    if (embed.url !== null) {
      const key = aiEmbedVideoKey(embed.url)
      if (!key || !given.has(key)) ungiven.push(`embeds[${index}].url`)
    }
  })
  const violations: AiDoctrineViolation[] = []
  if (unasked.length) {
    violations.push({
      rule: 16,
      code: 'plan-embed-not-asked',
      message:
        'A player is planned that the brief does not ask for: its words are not words of the brief asking for a video. Take it off the plan; a film from the media library plays in a Video.',
      paths: unasked,
    })
  }
  if (ungiven.length) {
    violations.push({
      rule: 16,
      code: 'plan-embed-link-not-given',
      message:
        "A planned player's link is not one the brief gives. Give the brief's own link, or null for the site owner to paste.",
      paths: ungiven,
    })
  }
  return violations
}

/**
 * Every plan rule, against the site inventory the plan was made from and,
 * where the job read them, what it may create there (AGL-3030). `null`
 * capabilities restrict nothing: the doctrine applies whole.
 */
export function validateAiBuildPlan(
  plan: AiBuildPlan,
  inventory: AiSiteInventory | null,
  framing: AiCopyFraming = null,
  capabilities: AiPlanCapabilities | null = null,
): AiDoctrineViolation[] {
  return [
    ...detectPlanRepeats(plan, inventory, capabilities),
    ...detectPlanSplitLists(plan, inventory, capabilities),
    ...detectPlanOverFreeWall(plan, inventory, capabilities),
    ...detectPlanLayoutRegions(plan, inventory, capabilities),
    ...detectPlanUnreadableRegions(plan),
    ...detectPlanInlineForms(plan, inventory, capabilities),
    ...detectUntemplatedSimilarPages(plan, inventory),
    ...detectPlanLiteralColors(plan),
    ...detectPlanEmbeds(plan),
    ...detectCreateBeforeReuse(plan, inventory),
    ...detectPlanUncreatable(plan, capabilities),
    ...detectPlanUndeclaredCreations(plan, inventory, capabilities),
    ...detectPlanTypedData(plan, inventory, capabilities),
    ...detectMissingNavAndSeo(plan, inventory),
    ...detectOffVoiceCopy(aiPlanCopy(plan), framing),
    ...detectPlaceholderCopy(aiPlanCopy(plan)),
    ...detectMissedDuplicate(plan, inventory),
  ]
}
