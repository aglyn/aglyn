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

import { throwIfAiJobCanceled } from './ai-job-cancel'
import { aiSiteStyleTokens } from '../model/ai-site-kinds'
import { CANVAS_ROOT_ELEMENT_ID } from '@aglyn/aglyn/foundation/constants/canvas'
import type { AglynOrgBilling } from '@aglyn/aglyn/foundation/definitions/org-billing.types'
import { duplicateResource } from '@aglyn/tenant-data-admin/server/duplicate-resource'
import type { AiJob, AiJobOutput, AiJobPlan, AiJobReview } from '../model/ai-jobs.types'
import { aiHomeScreenIds, type AiSiteInventory } from '../model/ai-site-inventory'
import { AI_STEP_TIERS } from '../providers/catalog'
import { AI_ROUTING_TABLE, aiModelForStep } from '../providers/routing'
import {
  aiDoctrineTreeTool,
  runValidatedGeneration,
  type AiValidatedTree,
} from '../runtime/ai-doctrine'
import {
  walkTree,
  type AiDoctrineNode,
  type AiDoctrineTree,
  type AiDoctrineViolation,
} from '../runtime/ai-doctrine-validators'
import type { AiLoadEstimate } from '../runtime/ai-palette'
import type { AiSystemBlock } from '../runtime/ai-runtime'
import { readSiteInventory } from '../runtime/site-inventory'
import { registerAiJobAdmission, type AiJobAdmission } from './ai-job-admission'
import {
  aiBuildingPlanCreations,
  aiJobPlanCreationsRefusal,
  aiPlanCreationsRunMinimumMs,
} from './ai-job-plan-creations'
import { aiJobDraftId, aiOriginJobId } from './ai-job-draft-ids'
import {
  aiDraftAdmissionRefusal,
  aiDraftAllowanceRefusal,
  aiSiteLogoFields,
  aiSiteSubdomain,
  readAiDraft,
  readAiDraftNodes,
  aiJobContentActor,
  writeAiDraft,
  type AiDraftRecord,
} from './ai-job-drafts'
import {
  aiBracketedFactsNote,
  aiCopySourceLines,
  aiConfirmedPlan,
  aiDoctrineReview,
  aiGenerationSpent,
  aiJobBriefLine,
  aiLimitReview,
  aiModelNodeIds,
  aiPlacedComponentIds,
  aiPlanCreation,
  aiPlanReferenceLines,
  aiPlanReuseViolations,
  aiUnspentOutcome,
} from './ai-job-generation'
import { aiPlanRegionViolations, aiPlannedLayoutRegions } from './ai-job-plan-conformance'
import { aiLayoutSitePages, aiLayoutSitePagesLines, aiLayoutWithSitePages } from './ai-job-layout-site-pages'
import { aiLayoutInventedContactViolations, aiLayoutWithSiteName } from './ai-layout-site-facts'
import { aiLayoutWithFullHeight } from './ai-layout-full-height'
import type { AiJobStepRunner } from './ai-job-text-step'
import { AI_LAYOUT_FRAME_TOOL } from '../layout-language/ai-layout-language'
import {
  AI_JOB_LAYOUT_LANGUAGE_BUDGET,
  AI_LAYOUT_FRAME_KIND,
  aiJobLayoutLanguageInstructions,
  aiLayoutFrameCheck,
  aiLayoutFramePrompt,
  aiLayoutFrameTargets,
  aiLayoutHomeId,
  aiLayoutNavPages,
  aiLayoutFrameBrandOf,
  aiLayoutSiteFactsText,
  aiLayoutSiteFrameOf,
  aiLayoutSiteName,
  aiLayoutSourceFrameBuild,
  type AiLayoutFrameBuilt,
  type AiLayoutFrameInput,
} from './ai-job-layout-language'
import { AI_LAYOUT_LANGUAGE_THINKING, aiJobUsesLayoutLanguage, aiLayoutDesignOf } from './ai-job-page-language'
import { aiJobStepBudget } from './ai-job-budget'
import { registerAiJobStep } from './ai-jobs'
import { aiStoreFrameLinksOf } from '../model/ai-site-store-pages'

/**
 * The layout step (AGL-2909): the generation step of a `layout` job, run once
 * a member confirmed the job's plan.
 *
 * It builds ONE shared layout — a header with the site's navigation, the
 * Layout Slot each page renders in, a footer — through
 * `runValidatedGeneration('layout', …)`, so every building rule holds on the
 * tree before it is kept, and adds three checks of its own through `extend`: a
 * component the confirmed plan reuses is placed (rule 7), every region the
 * plan gives the layout is built (AGL-3024), and a navigation or menu
 * component the site already has is placed rather than drawn again (rule 1).
 *
 * The layout lands as a new draft (`ai-job-drafts.ts`): no screen uses it and
 * no layout nests it, so nothing on the live site changes until a member
 * assigns it. A plan that starts from a copy of a layout the site has gets
 * that copy, through the platform's duplicate module, and nothing generated —
 * so the copy is read back and held to the plan's regions the same way
 * (`aiCopiedLayoutReview`), because a branch that generates nothing is the one
 * branch where a promise can go unmet with no model to answer for it. A
 * source that already lacks a region the plan gives the layout is not copied
 * at all: the layout is built from it (AGL-3143 §14).
 *
 * A generation step runs on the job beat, never at an inline door: it
 * registers the least time its lookup rounds, its answer and its re-ask need
 * (AGL-3035), runs without extended thinking — the plan was reasoned out and
 * confirmed before it — and asks for no more of a tighter ceiling than the
 * doctrine's default for a layout than fits that time on the model it runs.
 */

/** The longest answer a layout may run to; the tree is held to the layout budget either way. */
export const AI_JOB_LAYOUT_MAX_TOKENS = AI_ROUTING_TABLE['job.layout'].maxTokens

/**
 * The layout step's time (AGL-3035, AGL-3036): its two inventory-lookup
 * rounds, its answer and its re-ask at the routing table's ceiling on the tier
 * `job.layout` is served from, fitted to what a beat can give a step.
 */
export const AI_JOB_LAYOUT_STEP_BUDGET = aiJobStepBudget({
  tier: AI_STEP_TIERS['job.layout'],
  maxTokens: AI_JOB_LAYOUT_MAX_TOKENS,
})

/** The least time one layout step needs before it starts. */
export const AI_JOB_LAYOUT_STEP_MINIMUM_MS = AI_JOB_LAYOUT_STEP_BUDGET.minimumMs

/** A layout's name when the plan names none. */
export const AI_JOB_LAYOUT_DEFAULT_NAME = 'Site layout'

/** The layout step's own instructions, cached after the doctrine. */
export const AI_JOB_LAYOUT_INSTRUCTIONS: readonly AiSystemBlock[] = [
  {
    text: [
      'You build one shared layout for a website: the frame every page of the site renders inside. Answer with submit_layout: the whole layout as one flat node map.',
      'A layout is a header, one Layout Slot and a footer, top to bottom. The header is an App Bar (muiAppBar) holding a Toolbar Content (muiToolbar) with the site’s name as text and its navigation. The footer is a Section (section) whose element is footer.',
      'Navigation links the site’s own pages by id: a Page Link (muiScreenLink) whose screenId is a page id from the site inventory, in the order the brief and the confirmed plan give, seven at most in the header. Never invent a page id, and never link a page by its address.',
      'When the site inventory lists a component whose name says it is navigation, a menu or a mega menu, place it in the header as an instance instead of building the navigation again. Place every component the confirmed plan reuses.',
      'The Layout Slot (layoutSlot) is where each page renders and is the page’s main landmark: leave its component unset or main, and put nothing inside it. A layout carries no h1, because every page brings its own.',
    ].join('\n'),
  },
]

/**
 * The layout job as the generation's user turn: the name, the brief, the
 * confirmed plan, and the layout a short copy would have started from
 * (`aiCopySourceLines`, AGL-3143 §14).
 */
export function aiJobLayoutPrompt(
  job: Pick<AiJob, 'brief'> & Partial<Pick<AiJob, 'inputs'>>,
  plan: AiJobPlan | null,
  name: string,
  source: readonly string[] = [],
): string {
  return [
    `Layout name: ${name}`,
    aiJobBriefLine(job),
    ...aiPlanReferenceLines(plan),
    // A scaffold's layout is built before its pages, whose navigation the platform writes (AGL-3596).
    ...aiLayoutSitePagesLines(aiLayoutSitePages(job.inputs)),
    ...source,
  ].join('\n')
}

/** A component name that says it is the site's navigation; a footer's links are not. */
const NAVIGATION_NAME = /\b(?:nav|navigation|navbar|menu|mega ?menu)\b/i
const FOOTER_NAME = /\bfooter\b/i

/** A node that links somewhere: a Screen Link, or a Button pointed at a screen or an address. */
function isLink(node: AiDoctrineNode): boolean {
  if (node.componentId === 'muiScreenLink') return true
  return (
    node.componentId === 'muiButton' &&
    (typeof node.props?.['screenId'] === 'string' || typeof node.props?.['href'] === 'string')
  )
}

/**
 * The layout door's checks on a tree the doctrine admitted: every component
 * the confirmed plan reuses is placed, every region the confirmed plan gives
 * the layout is built (AGL-3024), and navigation the site already keeps as a
 * component is placed rather than drawn again in the header.
 */
export function aiLayoutReuseCheck(
  inventory: AiSiteInventory | null,
  plan: AiJobPlan | null,
): (tree: AiValidatedTree) => AiDoctrineViolation[] {
  const components = inventory?.components ?? []
  const navigation = components.filter(
    (component) => NAVIGATION_NAME.test(component.name) && !FOOTER_NAME.test(component.name),
  )
  return (tree) => {
    const placed = aiPlacedComponentIds(tree)
    const violations: AiDoctrineViolation[] = [
      ...aiPlanReuseViolations(inventory, plan, placed, 'layout'),
      ...aiPlanRegionViolations(plan, {
        rootId: tree.rootId,
        nodes: tree.nodes as unknown as Record<string, AiDoctrineNode>,
      }),
    ]
    if (navigation.length && !navigation.some((component) => placed.has(component.id))) {
      const visits = walkTree({
        rootId: tree.rootId,
        nodes: tree.nodes as unknown as Record<string, AiDoctrineNode>,
      })
      const slot = visits.findIndex(({ node }) => node.componentId === 'layoutSlot')
      const header = slot === -1 ? visits : visits.slice(0, slot)
      const links = header.filter(({ node }) => isLink(node)).map(({ id }) => id)
      if (links.length >= 2) {
        violations.push({
          rule: 1,
          code: 'navigation-rebuilt',
          message: `The site already has the "${navigation[0].name}" component. Place it in the header instead of building the navigation again.`,
          nodeIds: aiModelNodeIds(links, tree.sourceIds),
        })
      }
    }
    return violations
  }
}

/**
 * Every check the layout door adds to the doctrine's: the reuse and region
 * checks above, and no contact detail the brief does not give (AGL-3596).
 */
export function aiLayoutChecks(
  inventory: AiSiteInventory | null,
  plan: AiJobPlan | null,
  brief: string,
): (tree: AiValidatedTree) => AiDoctrineViolation[] {
  const reuse = aiLayoutReuseCheck(inventory, plan)
  return (tree) => [
    ...reuse(tree),
    ...aiLayoutInventedContactViolations(
      { rootId: tree.rootId, nodes: tree.nodes as unknown as Record<string, AiDoctrineNode> },
      brief,
    ).map((violation) => ({ ...violation, nodeIds: aiModelNodeIds(violation.nodeIds ?? [], tree.sourceIds) })),
  ]
}

/**
 * The regions the confirmed plan gives the layout, against the layout a COPY
 * actually produced (AGL-3024); `null` when the copy keeps the plan, or when
 * the plan promised no region to keep.
 *
 * The duplicate branch generates nothing, so it is the one place a plan's
 * promise can go unmet without a model ever answering for it. A copy that
 * cannot be read — deleted between the write and this read, or stored under a
 * root this check does not know — settles nothing, and a promise this step
 * cannot settle is reviewed by a person rather than reported as kept.
 */
export async function aiCopiedLayoutReview(
  firestore: FirebaseFirestore.Firestore,
  input: { hostId: string; id: string; name: string; plan: AiJobPlan | null },
): Promise<AiJobReview | null> {
  const planned = aiPlannedLayoutRegions(input.plan)
  if (!planned.regions.length && !planned.unreadable.length) return null
  const stored = await readAiDraftNodes(firestore, {
    kind: 'layout',
    hostId: input.hostId,
    id: input.id,
  })
  const nodes = (stored?.nodes ?? {}) as unknown as Record<string, AiDoctrineNode>
  if (!nodes[CANVAS_ROOT_ELEMENT_ID]) {
    return {
      reason: 'doctrine',
      message: `"${input.name}" was copied from the layout the plan names, and this job could not read the copy back to check it has the regions the plan gives it. Open the layout and check it before you put a page in it.`,
      findings: [],
    }
  }
  const violations = aiPlanRegionViolations(input.plan, { rootId: CANVAS_ROOT_ELEMENT_ID, nodes })
  if (!violations.length) return null
  return aiDoctrineReview({
    message: `"${input.name}" is a copy of the layout the plan names, and a copy is all it is: ${violations[0].message}`,
    violations,
  })
}

/**
 * A layout job is admitted for a site of the job's own org with a shared
 * layout to spare, and confirmed only for a plan whose other creations it
 * builds (AGL-3143 §15).
 */
export const aiLayoutJobAdmission: AiJobAdmission = (context) =>
  aiDraftAdmissionRefusal(context.firestore, {
    orgId: context.orgId,
    hostId: context.hostId,
    kind: 'layout',
    org: context.org,
    ownCheck: (hostId) => aiJobPlanCreationsRefusal('layout', context, hostId),
  })

export interface AiJobLayoutStepDeps {
  /** The inventory reader; specs hand in a fake. */
  readInventory?: typeof readSiteInventory
  /** The platform's duplicate module, for a plan that starts from a copy. */
  duplicate?: typeof duplicateResource
}

export function createAiJobLayoutStep(deps: AiJobLayoutStepDeps = {}): AiJobStepRunner {
  const readInventory = deps.readInventory ?? readSiteInventory
  const duplicate = deps.duplicate ?? duplicateResource
  return async ({ job, now, signal, firestore, modelFor }) => {
    const hostId = job.hostId
    if (!hostId) throw new Error('a layout job names no site, and its admission refuses one')
    const output = (draft: AiDraftRecord, load?: AiLoadEstimate | null, note?: string | null): AiJobOutput => ({
      resource: 'layout',
      id: draft.id,
      versionId: draft.versionId,
      hostId,
      hostSubdomain: draft.hostSubdomain,
      label: draft.name,
      ...(load ? { load } : {}),
      ...(note ? { note } : {}),
    })
    // The switch's answer for this job, else the routing table's (AGL-2942).
    const model = modelFor?.('job.layout') ?? aiModelForStep('job.layout')

    // A run cut off after its draft was written reports that draft, found by the id the job recorded.
    const draftId = aiJobDraftId(job, 'layout')
    const written = await readAiDraft(firestore, { kind: 'layout', hostId, id: draftId })
    if (written) return aiUnspentOutcome(model, { outputs: [output(written)] })

    const [inventory, orgSnapshot] = await Promise.all([
      readInventory(job.orgId, hostId, { firestore }),
      firestore.collection('orgs').doc(job.orgId).get(),
    ])
    const org = (orgSnapshot.data() ?? null) as Partial<AglynOrgBilling> | null
    const plan = aiConfirmedPlan(job)
    const creation = aiPlanCreation(plan, 'layout')
    const name = creation?.name || AI_JOB_LAYOUT_DEFAULT_NAME

    // The plan starts from a copy of a layout the site has (rule 15): the copy
    // is the draft, and nothing is generated. A source gone since the plan
    // was made is built from the brief instead. A source that cannot keep the
    // plan's regions is built FROM instead (AGL-3143 §14), as the page step
    // builds from a short source: copying it could only end in the review
    // below, and Try again would copy the same thing. Only a source read and
    // found short diverts; one this step cannot read still copies, and the
    // review after the copy answers for it.
    const source = creation?.duplicateOf
      ? inventory.layouts.find((layout) => layout.id === creation.duplicateOf)
      : undefined
    const sourceReview = source
      ? await aiCopiedLayoutReview(firestore, { hostId, id: source.id, plan, name: source.name })
      : null
    const sourceShort = Boolean(sourceReview?.findings.length)
    const sourceTree =
      source && sourceShort ? await readAiDraftNodes(firestore, { kind: 'layout', hostId, id: source.id }) : null
    const sourceLines =
      source && sourceShort ? aiCopySourceLines('layout', source.name, sourceTree?.nodes ?? null) : []
    if (creation?.duplicateOf && source && !sourceShort) {
      const copy = await duplicate('layout', {
        orgId: job.orgId,
        hostId,
        sourceId: creation.duplicateOf,
        name,
        uid: job.createdBy,
        org: org as Record<string, unknown> | null,
        // The same claim the page step makes (AGL-3024): a copy core mints is
        // written under core's own id, never `draftId`, so a step that runs
        // again — a pass resumed, a run cut off after the copy — would mint a
        // second. The job's recorded id makes core replay the one it made.
        attemptKey: draftId,
      })
      if (copy.ok) {
        // A copy is not a build (AGL-3024). This branch generates nothing, so
        // whatever the plan promised BEYOND the source is not in the draft
        // unless the source already had it: a plan reading "from a copy of the
        // base layout, adding a sidebar" gets the base layout, the sidebar
        // nowhere in it, and until now reported Done. The copy's own regions
        // answer the plan's, and a copy that cannot be read answers nothing —
        // which is a stop for a person, never a Done.
        const review = await aiCopiedLayoutReview(firestore, { hostId, id: copy.id, plan, name })
        if (review) return aiUnspentOutcome(model, { review })
        const hostSubdomain = await aiSiteSubdomain(firestore, hostId)
        return aiUnspentOutcome(model, {
          outputs: [output({ id: copy.id, versionId: copy.versionId, name: copy.name, hostSubdomain })],
        })
      }
      if (copy.ok === false && copy.status === 403) {
        return aiUnspentOutcome(model, { review: aiLimitReview(copy.error) })
      }
    }

    const allowance = await aiDraftAllowanceRefusal(firestore, { kind: 'layout', hostId, org })
    if (allowance) return aiUnspentOutcome(model, { review: aiLimitReview(allowance) })

    if (aiJobUsesLayoutLanguage(job)) {
      // ── The header and footer designed in the layout language (AGL-3660) ──
      const siteName = aiLayoutSiteName(job)
      const pages = aiLayoutNavPages(job, inventory)
      const targets = aiLayoutFrameTargets(job, inventory)
      const frameInput: AiLayoutFrameInput = {
        ...aiSiteStyleTokens(job.inputs),
        siteName,
        homeId: aiLayoutHomeId(pages, inventory),
        pages,
        targets,
        // A site brought in may state what its own header and footer state (AGL-4084).
        extend: aiLayoutChecks(inventory, plan, [job.brief, aiLayoutSiteFactsText(job.inputs)].filter(Boolean).join('\n')),
        design: aiLayoutDesignOf(job, '/'),
        brand: aiLayoutFrameBrandOf(job.inputs, await aiSiteLogoFields(firestore, hostId)),
        storeLinks: aiStoreFrameLinksOf(job.inputs),
        // The frame's own words in the site's language (AGL-3760).
        ...(job.plan?.language ? { language: job.plan.language } : {}),
      }
      // A site brought in whose menu the reader found (AGL-4108): its own
      // header and footer, drawn by code, and no model asked. One that does
      // not pass the layout's checks is designed by the model instead.
      const source = aiLayoutSiteFrameOf(job.inputs)
      if (source) {
        const drawn = aiLayoutSourceFrameBuild({ ...frameInput, source })
        if (drawn.value) {
          throwIfAiJobCanceled(signal)
          const draft = await writeAiDraft(firestore, {
            kind: 'layout',
            hostId,
            id: draftId,
            uid: job.createdBy,
            actor: aiJobContentActor(job),
            org,
            name,
            nodes: drawn.value.nodes,
            aiJobId: aiOriginJobId(job),
            now,
          })
          if (draft.ok === false) {
            if (draft.status === 404) throw new Error(`site ${hostId} vanished while its layout was built`)
            return aiUnspentOutcome(model, { review: aiLimitReview(draft.error) })
          }
          return aiUnspentOutcome(model, { outputs: [output(draft, drawn.value.load)] })
        }
        console.error('ai layout: a source frame did not pass its checks; designing it instead', {
          jobId: job.$id,
          violations: drawn.violations.map((violation) => violation.code),
        })
      }
      const result = await runValidatedGeneration<AiLayoutFrameBuilt>(AI_LAYOUT_FRAME_KIND, {
        step: 'job.layout',
        model,
        instructions: aiJobLayoutLanguageInstructions(job),
        inventory,
        messages: [{ role: 'user', content: aiLayoutFramePrompt({ job, siteName, pages, targets }) }],
        tool: AI_LAYOUT_FRAME_TOOL,
        maxTokens: AI_JOB_LAYOUT_LANGUAGE_BUDGET.maxTokens(model),
        ...AI_LAYOUT_LANGUAGE_THINKING,
        check: aiLayoutFrameCheck(frameInput),
        ...(signal ? { signal } : {}),
      })
      const spent = aiGenerationSpent(result)
      if (result.status === 'refused') return { ...spent, refused: true }
      if (result.status === 'needs_input') return { ...spent, review: aiDoctrineReview(result) }
      // Never written once the job is canceled (AGL-3616).
      throwIfAiJobCanceled(signal)
      const draft = await writeAiDraft(firestore, {
        kind: 'layout',
        hostId,
        id: draftId,
        uid: job.createdBy,
        actor: aiJobContentActor(job),
        org,
        name,
        nodes: result.value.nodes,
        aiJobId: aiOriginJobId(job),
        now,
      })
      if (draft.ok === false) {
        if (draft.status === 404) throw new Error(`site ${hostId} vanished while its layout was generated`)
        return { ...spent, review: aiLimitReview(draft.error) }
      }
      const note = aiBracketedFactsNote({
        tree: { rootId: result.value.rootId, nodes: result.value.nodes as unknown as AiDoctrineTree['nodes'] },
        inventory,
      })
      return { ...spent, outputs: [output(draft, result.value.load, note)] }
    }

    // The pages a site scaffold builds after this layout (AGL-3596): their
    // ids are the plan's, so the header links them by id, written by the
    // platform before the doctrine checks the tree.
    const sitePages = aiLayoutSitePages(job.inputs)
    const result = await runValidatedGeneration('layout', {
      step: 'job.layout',
      model,
      instructions: AI_JOB_LAYOUT_INSTRUCTIONS,
      inventory,
      messages: [{ role: 'user', content: aiJobLayoutPrompt(job, plan, name, sourceLines) }],
      tool: aiDoctrineTreeTool('layout'),
      maxTokens: AI_JOB_LAYOUT_STEP_BUDGET.maxTokens(model),
      ...(AI_ROUTING_TABLE['job.layout'].thinking ? { thinking: AI_ROUTING_TABLE['job.layout'].thinking } : {}),
      ...(AI_ROUTING_TABLE['job.layout'].effort ? { effort: AI_ROUTING_TABLE['job.layout'].effort } : {}),
      extend: aiLayoutChecks(inventory, plan, job.brief),
      // The site's name is written as the token that reads it, and the
      // layout fills the window so a short page keeps its footer at the
      // bottom (AGL-3596).
      complete: (tree: unknown) =>
        aiLayoutWithFullHeight(
          aiLayoutWithSiteName(
            sitePages.length ? aiLayoutWithSitePages(tree, sitePages, { homeScreenIds: aiHomeScreenIds(inventory) }) : tree,
            typeof job.inputs?.['businessName'] === 'string' ? job.inputs['businessName'] : null,
          ),
        ),
      ...(sitePages.length
        ? { context: { screenIds: [...inventory.screens.map((screen) => screen.id), ...sitePages.map((page) => page.id)] } }
        : {}),
      ...(signal ? { signal } : {}),
    })
    const spent = aiGenerationSpent(result)
    if (result.status === 'refused') return { ...spent, refused: true }
    if (result.status === 'needs_input') return { ...spent, review: aiDoctrineReview(result) }

    // Never written once the job is canceled (AGL-3616).
    throwIfAiJobCanceled(signal)
    const draft = await writeAiDraft(firestore, {
      kind: 'layout',
      hostId,
      id: draftId,
      uid: job.createdBy,
      actor: aiJobContentActor(job),
      org,
      name,
      nodes: result.value.nodes,
      aiJobId: aiOriginJobId(job),
      now,
    })
    if (draft.ok === false) {
      if (draft.status === 404) throw new Error(`site ${hostId} vanished while its layout was generated`)
      return { ...spent, review: aiLimitReview(draft.error) }
    }
    // The facts the brief did not give, which the member fills before publishing (AGL-3056).
    const note = aiBracketedFactsNote({
      tree: { rootId: result.value.rootId, nodes: result.value.nodes as unknown as AiDoctrineTree['nodes'] },
      inventory,
    })
    return { ...spent, outputs: [output(draft, result.value.load, note)] }
  }
}

/** The layout step, building the components and forms its plan creates before the layout (AGL-3143 §15). */
export const runAiJobLayoutStep = aiBuildingPlanCreations('layout', 'job.layout', createAiJobLayoutStep())

/** Registers the layout step and the check a layout job passes before it is created or resumed. */
export function registerAiLayoutJob(): void {
  registerAiJobStep('layout', runAiJobLayoutStep, {
    minimumMs: AI_JOB_LAYOUT_STEP_MINIMUM_MS,
    minimumMsFor: aiPlanCreationsRunMinimumMs('layout'),
  })
  registerAiJobAdmission('layout', aiLayoutJobAdmission)
}
