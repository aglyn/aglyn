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
import { buildPageMarkdown } from '@aglyn/aglyn/app-utils/page-markdown'
import { SCREEN_SEO_TEXT_GUIDANCE } from '@aglyn/aglyn/app-utils/screen-seo-fields'
import { SCREEN_ROOT_PATH, screenRoutePathToUrl } from '@aglyn/aglyn/app-utils/screen-route'
import { CANVAS_ROOT_ELEMENT_ID } from '@aglyn/aglyn/foundation/constants/canvas'
import type { NodesMap } from '@aglyn/aglyn/types/nodes'
import type { AglynOrgBilling } from '@aglyn/aglyn/foundation/definitions/org-billing.types'
import { duplicateResource } from '@aglyn/tenant-data-admin/server/duplicate-resource'
import { AI_BUILD_PLAN_LIMITS, aiPlanEmbedsFor, type AiBuildPlanScreen } from '../model/ai-build-plan'
import {
  AI_PAGE_CREATE_KINDS,
  aiPageCreationRefusal,
  aiPagePlanRefusal,
  parseAiPageJobInputs,
} from '../model/ai-page-job'
import { aiPlanCapabilitiesForJob, aiPlanUncreatable } from '../model/ai-plan-capabilities'
import { aiSiteWords } from '../model/ai-site-job'
import type { AiJob, AiJobOutput, AiJobPlan, AiJobReview } from '../model/ai-jobs.types'
import { aiModelForStep } from '../providers/routing'
import { aiDoctrineNeedsInputMessage, runValidatedGeneration } from '../runtime/ai-doctrine'
import {
  aiClipAtWord,
  aiSettleMechanicalRules,
  aiSettlePlaceholderItems,
  aiSettleUnrelatedScreenLinks,
  validateAiDoctrineTree,
  type AiDoctrineTree,
} from '../runtime/ai-doctrine-validators'
import type { AiLoadEstimate } from '../runtime/ai-palette'
import { aiHasPlaceholderToken } from '../runtime/ai-placeholder-tokens'
import { AI_SEO_FIELDS_MAX_TOKENS, generateSeoFields } from '../runtime/seo-fields'
import { readSiteInventory } from '../runtime/site-inventory'
import type { AiSiteInventory } from '../model/ai-site-inventory'
import { registerAiJobAdmission, type AiJobAdmission } from './ai-job-admission'
import { aiGenerationWorstCaseMs } from './ai-job-budget'
import { aiJobDraftId, aiOriginJobId } from './ai-job-draft-ids'
import {
  aiBuildsWithComponents,
  aiDraftAdmissionRefusal,
  aiDraftAllowanceRefusal,
  aiSiteSubdomain,
  readAiDraft,
  readAiDraftNodes,
  readAiPlanCapabilities,
  aiJobContentActor,
  updateAiDraftNodes,
  writeAiDraft,
  writeAiDraftScreenSeo,
  type AiDraftRecord,
} from './ai-job-drafts'
import {
  aiBracketedFactsNote,
  aiConfirmedPlan,
  aiDoctrineReview,
  aiGenerationSpent,
  aiLimitReview,
  aiModelNodeIds,
  aiUnspentOutcome,
} from './ai-job-generation'
import {
  AI_JOB_PAGE_SECTION_MAX_TOKENS,
  AI_JOB_PAGE_SECTION_TOKENS,
  AI_JOB_PAGE_STEP_BUDGET,
  AI_JOB_PAGE_STEP_MINIMUM_MS,
  aiJobPageSectionMaxTokens,
} from './ai-job-page-budget'
import {
  AI_JOB_PAGE_INSTRUCTIONS,
  AI_PAGE_SECTION_TOOL,
  aiEmptyPage,
  aiPageCheckContext,
  aiPageLinkablePages,
  aiPageRecordNote,
  aiPageRecordTemplate,
  aiPageRecordTokens,
  aiPageSectionCheck,
  aiPageSectionNodeId,
  aiPageSectionPrompt,
  aiPageSectionSmaller,
  aiPageSectionWithRecordImage,
  aiPageWithSection,
  type AiPageSection,
} from './ai-job-page-sections'
import { aiLayoutSitePages } from './ai-job-layout-site-pages'
import { aiResolveLayoutPictures, type AiLayoutPicturePhoto, type AiLayoutPictureSource } from '../layout-language/ai-layout-pictures'
import { aiLayoutEvenCardPictures, aiLayoutWithoutHollowSections } from '../layout-language/ai-layout-gaps'
import { pluginMediaIngest } from '@aglyn/aglyn/plugin-manager/plugin-media-ingest'
import type { AiImageProvider } from '../providers/image-contract'
import { vertexImageProvider } from '../providers/vertex-image'
import { assistBandRefuses } from '../usage/assist-credits'
import { publicAssistQuota } from '../usage/assist-usage'
import { aiSiteImportPagePicturesOf, aiSiteImportPictureMaker, aiSiteImportPictureSource, aiSiteImportPictureTally } from './ai-site-import-pictures'
import type { AiSiteStarterSlot } from '../model/ai-site-photos'
import { aiLayoutPagePhotosOf, aiLayoutSitePhotoSource } from './ai-layout-owner-photos'
import {
  AI_STOCK_PHOTO_AVOID_INPUT,
  AI_STOCK_PHOTO_JOB_PHOTOS_INPUT,
  AI_STOCK_PHOTO_LATE_PASS_INPUT,
  AI_STOCK_PHOTO_PAGES_INPUT,
  aiLayoutStockPhotoSource,
  aiStockJobPhotosOf,
  aiStockPhotoWordsOf,
  aiStockPlacedPhotos,
  aiStockPlacedSrcs,
} from './ai-layout-stock-photos'
import { AI_PLAN_ITEMS_MIN, aiPlanCopiedPageViolations } from './ai-job-plan-conformance'
import {
  AI_JOB_PAGE_LANGUAGE_BUDGET,
  aiJobUsesLayoutLanguage,
  aiLayoutListingContext,
  aiLayoutPageTargets,
  aiLayoutLeftOutNote,
  aiLayoutMotionSiteOf,
  aiRunLayoutPage,
  type AiLayoutStartPage,
} from './ai-job-page-language'
import { aiSiteImportDocumentOf } from './ai-site-import-document'
import { AI_SITE_IMPORT_MAX_SECTIONS } from '../model/ai-site-import'
import { aiImportedPageListing, aiImportedPageListingOwed, aiImportPageModel, aiSiteImportLinkablePages } from './ai-site-import-compile'
import { aiWithSiteMotion } from '../layout-language/ai-layout-motion'
import {
  aiCreationUnit,
  aiRunJobUnit,
  aiSiteBuiltRefs,
  aiSitePendingUnits,
  aiSiteUnitJob,
  type AiSiteUnit,
} from './ai-job-site-step'
import type { AiJobStepOutcome, AiJobStepRunner } from './ai-job-text-step'
import {
  aiJobStepRunMinimumMs,
  aiJobStepRunnerFor,
  registerAiJobStep,
  registerAiJobStepPasses,
} from './ai-jobs'

/**
 * The page step (AGL-2907): the generation step of a `page` job, run once a
 * member confirmed the job's plan. It builds ONE screen, section by section,
 * from what the site already has, and leaves it an unpublished draft.
 *
 * ── Why a page is built in passes ────────────────────────────────────────
 *
 * A page is far larger than one answer the job beat can wait for: the beat
 * gives a step what is left of its budget, and a whole page, answered and re-asked,
 * takes several times that. The confirmed plan already names the page's
 * sections, so the step builds one section per pass and asks the machine to
 * continue. Every pass is one reservation and one generation — the section's
 * lookup rounds, its answer and, when it breaks a rule, its one re-ask — sized
 * so that worst case fits `AI_JOB_PAGE_STEP_MINIMUM_MS`, which the step
 * registers as the least time a section pass needs before it starts.
 *
 *  - The first pass builds the top section, which holds the page's h1, and
 *    writes the draft screen and its first version.
 *  - Each later pass builds the next section and adds it to that version.
 *  - The last pass generates no tree: it holds the whole page to the
 *    doctrine, writes the search title and description, and reports the
 *    draft with its measured weight and a navigation proposal.
 *
 * How a section is asked for and held to the rules as part of the page is
 * `ai-job-page-sections.ts`.
 *
 * ── What the plan creates comes first (AGL-3031) ─────────────────────────
 *
 * A plan that creates a layout, forms or components is built in the same job,
 * before its page, one creation a pass, through the site scaffold's unit
 * machinery: each creation is handed to the step that builds that kind, under
 * a job derived from this one, and lands as the draft that step writes. Where
 * the job stands is read from its outputs, so nothing is kept anywhere else.
 * Once every creation is built, the page's passes run on the plan with each
 * `new:<name>` resolved to the record that was built, which the site's
 * inventory now lists — so the page places the new component and binds the new
 * form by id, and renders inside the new layout, exactly as it would one the
 * site always had. A pass that builds a creation needs the time the step that
 * builds it registers, not a section's (`aiPageJobRunMinimumMs`, AGL-3035), so
 * neither the beat nor a door starts it with only a section's time left.
 *
 * ── Never published ──────────────────────────────────────────────────────
 *
 * The draft is written the way `/api/hosts/resources` and
 * `/api/hosts/versions` write a screen and its first version, and nothing
 * else is touched: not the host document, whose routing map is what the live
 * site serves, and no collection, store, layout or navigation pointer
 * (`ai-job-drafts.ts`). A screen the routing map does not name serves nothing
 * until a member publishes it.
 */

/**
 * A section pass's time, and the ceiling each pass asks on each model, are
 * declared apart from the step (`ai-job-page-budget.ts`): the site scaffold
 * builds its pages through this step and reads them without loading it.
 */
export {
  AI_JOB_PAGE_SECTION_MAX_TOKENS,
  AI_JOB_PAGE_SECTION_TOKENS,
  AI_JOB_PAGE_STEP_BUDGET,
  AI_JOB_PAGE_STEP_MINIMUM_MS,
  aiJobPageSectionMaxTokens,
}

/**
 * Tokens one element takes in a section's answer, ESTIMATED: the tree as JSON
 * text inside the tool call, at four characters a token. Measured on the ten
 * golden pages at a median of 38 and a most of 43 over their 39 sections, and
 * `ai-job-page-evals.spec.ts` holds every golden section under it.
 */
export const AI_JOB_PAGE_TOKENS_PER_ELEMENT = 45

/**
 * Real tokens to every token estimated at four characters (AGL-3042). A
 * section's ceiling is counted by the provider in its own tokens, which run
 * above that estimate. MEASURED on the first live document run on a Free
 * workspace (AGL-3024, test-org, 2026-09-16), as the cache read of a request
 * over the estimate of the same cached prefix: 4,059 over 2,825 for the page
 * plan and 6,649 over 4,310 for the layout, the higher of the two, 1.5427 —
 * the ratio `ai-job-free-page.spec.ts` prices a Free page at. It is measured on
 * prompt text; an answer's own is read off a recorded pass, whose output
 * tokens the step's record keeps (`lastRuns`), beside the section it stored.
 */
export const AI_JOB_PAGE_REAL_TOKENS_PER_ESTIMATED = Math.max(4_059 / 2_825, 6_649 / 4_310)

/**
 * Real tokens one element takes in a section's answer: the estimate at its
 * golden most, in real tokens, rounded up — 45 × 1.5427 → 70 (AGL-3042).
 */
export const AI_JOB_PAGE_REAL_TOKENS_PER_ELEMENT = Math.ceil(
  AI_JOB_PAGE_TOKENS_PER_ELEMENT * AI_JOB_PAGE_REAL_TOKENS_PER_ESTIMATED,
)

/**
 * The most elements a section's request asks it to keep under at an answer
 * ceiling: 15 at the balanced tier's 1,050 (AGL-3042). Counted in real
 * tokens, because the ceiling is: counted in the estimate, the budget is 23
 * elements, which a section of the goldens' largest elements fills at 1,597
 * real tokens — half as much again as the ceiling that cuts it off.
 */
export function aiJobPageSectionMaxElements(maxTokens: number): number {
  return Math.max(1, Math.floor(maxTokens / AI_JOB_PAGE_REAL_TOKENS_PER_ELEMENT))
}

/** A page's name when the plan names none. */
export const AI_JOB_PAGE_DEFAULT_NAME = 'New page'

export const AI_JOB_PAGE_NO_PLAN_COPY = 'This page job has no confirmed plan to build.'
export const AI_JOB_PAGE_DELETED_COPY = 'The draft page was deleted while it was being built.'

/** A creation the plan names that this deployment has no step to build. */
export const AI_JOB_PAGE_CREATION_UNAVAILABLE_COPY =
  'This page needs something that cannot be built here yet. Describe the page again.'

/** A creation that finished without reporting what it built; the page cannot place it. */
export const AI_JOB_PAGE_CREATION_EMPTY_COPY =
  'Part of this page could not be built. Describe the page again.'

/**
 * What a page refused on its last pass tells the member after the plain
 * refusal (AGL-3143, AGL-3596). The draft is reported with the review, and
 * mending its layout in the editor is what lets the next pass finish the job.
 */
export const AI_JOB_PAGE_REFUSED_DRAFT_COPY = 'The draft is yours to open: fix its layout in the editor, then try again.'

/**
 * The most passes a page job may take (AGL-3031): every creation the plan
 * limits admit, every section they admit, and the last pass that reports the
 * draft. A creation's step builds it in one pass, and a page one section a
 * pass, so a runner that never finishes is still bounded while a real page is
 * not.
 */
export const AI_JOB_PAGE_MAX_PASSES = AI_BUILD_PLAN_LIMITS.create + AI_BUILD_PLAN_LIMITS.sections + 1

/**
 * The units a plan's creations are built as, in the order a scaffold builds
 * them: the layout, then the forms, then the components. Each is addressed by
 * its place in the plan, so a unit run again finds its own draft.
 */
export function aiPageJobUnits(plan: Pick<AiJobPlan, 'create'>): AiSiteUnit[] {
  return AI_PAGE_CREATE_KINDS.flatMap((kind) =>
    plan.create.flatMap((creation, index) => {
      if (creation.kind !== kind) return []
      const unit = aiCreationUnit(creation, `c${index}`)
      return unit ? [unit] : []
    }),
  )
}

/**
 * The least time this page job's next pass needs (AGL-3035). A pass that
 * builds a creation hands it to the step registered for that kind, under the
 * job derived for it, so it needs what that step registers for that job — a
 * layout's time, not a section's. Every other pass — a section, the last one —
 * needs a section pass's.
 */
export function aiPageJobRunMinimumMs(job: AiJob): number {
  const confirmed = aiConfirmedPlan(job)
  // A page built in the layout language is one answer for the whole page (AGL-3660).
  const pagePass = aiJobUsesLayoutLanguage(job) ? AI_JOB_PAGE_LANGUAGE_BUDGET.minimumMs : AI_JOB_PAGE_STEP_MINIMUM_MS
  if (!confirmed) return pagePass
  const units = aiPageJobUnits(confirmed)
  const outputs = job.outputs ?? []
  const [unit] = aiSitePendingUnits(units, outputs)
  if (!unit) return pagePass
  return aiJobStepRunMinimumMs(aiSiteUnitJob(job, unit, aiSiteBuiltRefs(units, outputs)))
}

/**
 * The one-segment address a draft asks for, from the plan's slug; `/` for a
 * planned home page, which asks for the root rather than for an address made
 * from its name (AGL-3596).
 */
export function aiPageDraftSlug(screen: Pick<AiBuildPlanScreen, 'slug'>): string {
  const segments = screen.slug.split('/').map((part) => part.trim()).filter(Boolean)
  if (!segments.length && screen.slug.trim() === SCREEN_ROOT_PATH) return SCREEN_ROOT_PATH
  return segments[segments.length - 1] ?? ''
}

/**
 * The layout a site's pages render inside (AGL-3596): the one its home page
 * uses, else the one the most pages use, else the site's only layout. `null`
 * for a site with no layout, or several and no page to choose between them.
 */
export function aiSiteDefaultLayoutId(
  inventory: Pick<AiSiteInventory, 'layouts' | 'screens'>,
): string | null {
  const layouts = new Set(inventory.layouts.map((row) => row.id))
  if (!layouts.size) return null
  const pages = inventory.screens.filter(
    (row) => !row.template && row.layoutId && layouts.has(row.layoutId),
  )
  const home = pages.find((row) => row.slug.trim() === SCREEN_ROOT_PATH)
  if (home?.layoutId) return home.layoutId
  const counts = new Map<string, number>()
  for (const row of pages) counts.set(row.layoutId as string, (counts.get(row.layoutId as string) ?? 0) + 1)
  const [mostUsed] = [...counts.entries()].sort((a, b) => b[1] - a[1])
  if (mostUsed) return mostUsed[0]
  return layouts.size === 1 ? [...layouts][0] : null
}

/**
 * The layout a page draft renders inside: the plan's, where the site has it,
 * else the site's own (AGL-3596). A page the plan named no layout for used to
 * be written with none, and so with no header and no footer, beside pages
 * that had them.
 */
export function aiPageDraftLayoutId(
  screen: Pick<AiBuildPlanScreen, 'layout'>,
  inventory: Pick<AiSiteInventory, 'layouts' | 'screens'>,
): string | null {
  if (screen.layout && inventory.layouts.some((row) => row.id === screen.layout)) return screen.layout
  return aiSiteDefaultLayoutId(inventory)
}

/** The site's name as its visitors see it, read the way the SEO step reads it. */
function siteNameOf(host: FirebaseFirestore.DocumentSnapshot): string {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  return text(host.get('seo.title')) || text(host.get('displayName')) || text(host.get('subdomain'))
}

/**
 * The counts the confirmed plan's sections promised, against the page a COPY
 * actually produced (AGL-3024); `null` when the copy keeps the plan, or when
 * the plan promised no count to keep.
 *
 * The same hole the layout copy had (`aiCopiedLayoutReview`), on the kind the
 * defect was measured on. This branch generates nothing, so no model ever
 * answers for the plan: a plan reading "start from the Services page, one
 * card per practice area" gets the Services page and whatever IT had, and
 * until now reported `Done` — the one report that tells a customer there is
 * no reason to re-read the page.
 *
 * A copy that cannot be read back settles nothing, and a promise this step
 * cannot settle is reviewed by a person rather than reported as kept.
 */
export async function aiCopiedPageReview(
  firestore: FirebaseFirestore.Firestore,
  input: { hostId: string; id: string; name: string; screen: Pick<AiBuildPlanScreen, 'sections'> },
): Promise<AiJobReview | null> {
  if (!input.screen.sections.some((section) => section.items >= AI_PLAN_ITEMS_MIN)) return null
  const stored = await readAiDraftNodes(firestore, { kind: 'screen', hostId: input.hostId, id: input.id })
  const nodes = (stored?.nodes ?? {}) as unknown as AiDoctrineTree['nodes']
  if (!nodes[CANVAS_ROOT_ELEMENT_ID]) {
    return {
      reason: 'doctrine',
      message: `"${input.name}" was copied from the page the plan names, and this job could not read the copy back to check it shows what the plan says it shows. Open the page and check it before you put it in front of anyone.`,
      findings: [],
    }
  }
  const violations = aiPlanCopiedPageViolations(input.screen, { rootId: CANVAS_ROOT_ELEMENT_ID, nodes })
  if (!violations.length) return null
  return aiDoctrineReview({
    message: `"${input.name}" is a copy of the page the plan names, and a copy is all it is: ${violations[0].message}`,
    violations,
  })
}

/**
 * A page job is admitted with inputs that read, for a site of the job's own
 * org with a screen to spare; and confirmed only for a plan it can build —
 * one screen, whose creations are ones a page job builds, this deployment has
 * a step for, and this workspace may still make on this site (AGL-3031).
 */
export const aiPageJobAdmission: AiJobAdmission = async (context) => {
  const inputs = parseAiPageJobInputs(context.inputs)
  if (typeof inputs === 'string') return { status: 400, error: inputs }
  const plan = context.plan
  if (plan) {
    const refusal = aiPagePlanRefusal(plan)
    if (refusal) return { status: 400, error: refusal }
    if (aiPageJobUnits(plan).some((unit) => !aiJobStepRunnerFor(unit.jobKind))) {
      return { status: 400, error: AI_JOB_PAGE_CREATION_UNAVAILABLE_COPY }
    }
  }
  const org = context.org as Partial<AglynOrgBilling> | null
  return aiDraftAdmissionRefusal(context.firestore, {
    orgId: context.orgId,
    hostId: context.hostId,
    kind: 'screen',
    noun: 'page',
    org,
    // What the workspace may still make here, read once the site is known to
    // be the org's: the site may have changed since the plan was told.
    ...(plan?.create.length
      ? {
          ownCheck: async (hostId: string) => {
            const capabilities = aiPlanCapabilitiesForJob(
              await readAiPlanCapabilities(context.firestore, { hostId, org }),
              { noun: 'a page job', creates: AI_PAGE_CREATE_KINDS },
            )
            const refusal = aiPageCreationRefusal(aiPlanUncreatable(plan, capabilities))
            return refusal ? { status: 403 as const, error: refusal } : null
          },
        }
      : {}),
  })
}

/**
 * The site's page a page of a build or a site starts from (AGL-3832): the
 * plan's `duplicateOf`, by its name and its words, for the page's prompt.
 * Only a page the site has, and never its starter home page, which is a
 * placeholder rather than words of the owner's (AGL-3596) — nor an entry
 * template, whose words are its records'. `null` when there is no such page
 * or its words cannot be read: the page is then built from its plan alone.
 */
export async function aiPageStartPage(
  firestore: Parameters<typeof readAiDraftNodes>[0],
  input: { hostId: string; screen: Pick<AiBuildPlanScreen, 'duplicateOf'>; inventory: Pick<AiSiteInventory, 'screens'> },
  readNodes: typeof readAiDraftNodes = readAiDraftNodes,
): Promise<AiLayoutStartPage | null> {
  const id = input.screen.duplicateOf
  const row = id ? input.inventory.screens.find((one) => one.id === id && !one.template && !one.replaceable) : undefined
  if (!row) return null
  const stored = await readNodes(firestore, { kind: 'screen', hostId: input.hostId, id: row.id }).catch(() => null)
  const text = stored ? buildPageMarkdown({ nodes: stored.nodes as never, rootId: CANVAS_ROOT_ELEMENT_ID }).trim() : ''
  return text ? { label: row.name, text } : null
}

/**
 * The library photos the job's other pages already show (AGL-3660): read
 * from the screen drafts a site job names for its page unit
 * (`AI_STOCK_PHOTO_PAGES_INPUT`), never this page's own, so a pass repeated
 * over it keeps its photos, and those its datasets' records show
 * (`AI_STOCK_PHOTO_AVOID_INPUT`, AGL-3616). Empty on any failure: a repeat is better than a
 * page that fails over decoration.
 */
export async function aiJobPagesPlacedPhotos(
  firestore: Parameters<typeof readAiDraftNodes>[0],
  input: { hostId: string; job: Pick<AiJob, 'inputs'>; draftId: string },
  readNodes: typeof readAiDraftNodes = readAiDraftNodes,
): Promise<string[]> {
  return (await aiJobPlacedPhotos(firestore, input, readNodes)).avoid
}

/**
 * What the job already placed on this site (AGL-3660, AGL-3988), read once:
 * the library photos a page does not place again (`avoid`,
 * {@link aiJobPagesPlacedPhotos}), and the same photos with their size and
 * words (`photos`), which a slot the library failed takes before any
 * starter: the other pages' pictures and the datasets' records' photos the
 * job names (`AI_STOCK_PHOTO_JOB_PHOTOS_INPUT`). Empty on any failure.
 */
export async function aiJobPlacedPhotos(
  firestore: Parameters<typeof readAiDraftNodes>[0],
  input: { hostId: string; job: Pick<AiJob, 'inputs'>; draftId: string },
  readNodes: typeof readAiDraftNodes = readAiDraftNodes,
): Promise<{ avoid: string[]; photos: AiLayoutPicturePhoto[] }> {
  const listed = input.job.inputs?.[AI_STOCK_PHOTO_PAGES_INPUT]
  const ids = Array.isArray(listed)
    ? [...new Set(listed.filter((id): id is string => typeof id === 'string' && !!id && id !== input.draftId))]
    : []
  // What the site's datasets' records show (AGL-3616), named by the job.
  const elsewhere = input.job.inputs?.[AI_STOCK_PHOTO_AVOID_INPUT]
  const shown = Array.isArray(elsewhere)
    ? elsewhere.filter((src): src is string => typeof src === 'string' && src.startsWith('media:'))
    : []
  // The same records' photos with their size and words (AGL-3988).
  const records = aiStockJobPhotosOf(input.job.inputs?.[AI_STOCK_PHOTO_JOB_PHOTOS_INPUT])
  const read = ids.length
    ? await Promise.all(ids.map((id) => readNodes(firestore, { kind: 'screen', hostId: input.hostId, id }).catch(() => null)))
    : []
  const pages = read.flatMap((stored) => aiStockPlacedPhotos(stored?.nodes))
  const seen = new Set<string>()
  const photos = [...records, ...pages].filter((photo) => !seen.has(photo.src) && seen.add(photo.src))
  return {
    avoid: [...new Set([...shown, ...read.flatMap((stored) => aiStockPlacedSrcs(stored?.nodes))])],
    photos,
  }
}

export interface AiJobPageStepDeps {
  /** The inventory reader; specs hand in a fake. */
  readInventory?: typeof readSiteInventory
  /** The platform's duplicate module, for a plan that starts from a copy. */
  duplicate?: typeof duplicateResource
  /** The listing generator (AGL-2910). */
  seoFields?: typeof generateSeoFields
  /** The runners a plan's creations are built by (AGL-3031); the registry's otherwise. */
  runnerFor?: typeof aiJobStepRunnerFor
  /** The stock photo source of a language page's pictures (AGL-3660); core's provider otherwise. */
  stockPhotos?: typeof aiLayoutSitePhotoSource
  /** A redesign's generated pictures (AGL-4152): what makes them, and what it makes them through; the deployment's otherwise. */
  pictureMaker?: typeof aiSiteImportPictureMaker
  imageProvider?: () => AiImageProvider | null
  ingest?: typeof pluginMediaIngest
}

export function createAiJobPageStep(deps: AiJobPageStepDeps = {}): AiJobStepRunner {
  const readInventory = deps.readInventory ?? readSiteInventory
  const duplicate = deps.duplicate ?? duplicateResource
  const seoFields = deps.seoFields ?? generateSeoFields
  const runnerFor = deps.runnerFor ?? aiJobStepRunnerFor
  return async (stepContext): Promise<AiJobStepOutcome> => {
    const { job, now, signal, firestore, modelFor } = stepContext
    const hostId = job.hostId
    if (!hostId) throw new Error('a page job names no site, and its admission refuses one')
    // A page brought in from its owner's site (AGL-4084, AGL-4107).
    const imported = aiSiteImportDocumentOf(job.inputs)
    // The switch's answer for this job, else the routing table's (AGL-2942).
    // A page brought in asks its design answer on the page step's own tier,
    // whatever the deployment's default model is (AGL-4107): the 10/29 import
    // ran every page on a smaller model the environment named, and laid them
    // out wrong.
    const model = imported ? aiImportPageModel(modelFor) : (modelFor?.('job.page') ?? aiModelForStep('job.page'))
    const confirmed = aiConfirmedPlan(job)
    if (!confirmed) return { ...aiUnspentOutcome(model), failure: AI_JOB_PAGE_NO_PLAN_COPY }
    // The resume door refuses such a plan at confirmation; one confirmed
    // before a site changed still stops here, before any spend.
    const refusal = aiPagePlanRefusal(confirmed)
    if (refusal) return { ...aiUnspentOutcome(model), failure: refusal }

    // ── The creations first (AGL-3031): one a pass, by the steps that own them ──
    const units = aiPageJobUnits(confirmed)
    const outputs = job.outputs ?? []
    const [unit] = aiSitePendingUnits(units, outputs)
    if (unit) {
      const runner = runnerFor(unit.jobKind)
      if (!runner) return { ...aiUnspentOutcome(model), failure: AI_JOB_PAGE_CREATION_UNAVAILABLE_COPY }
      const pass = await aiRunJobUnit(stepContext, {
        unit,
        units,
        runner,
        emptyCopy: AI_JOB_PAGE_CREATION_EMPTY_COPY,
      })
      // A built creation is followed by the next, or by the page's first section.
      return pass.built ? { ...pass.outcome, continue: true } : pass.outcome
    }
    // The page's plan with every creation resolved to the record it built, as
    // a scaffold's page is planned against what the scaffold built.
    const plan: AiJobPlan = units.length
      ? (aiSiteUnitJob(
          job,
          {
            kind: 'page',
            jobKind: 'page',
            resource: 'screen',
            slot: 'page',
            screen: confirmed.screens[0],
            label: confirmed.screens[0].title,
          },
          aiSiteBuiltRefs(units, outputs),
        ).plan as AiJobPlan)
      : confirmed
    const screen = plan.screens[0] as AiBuildPlanScreen
    const name = screen.title || AI_JOB_PAGE_DEFAULT_NAME
    const slug = aiPageDraftSlug(screen)
    const sectionIds = screen.sections.map((_, index) => aiPageSectionNodeId(job.$id, index))
    // The draft screen, by the id the job recorded for it: every pass writes and finds the same one.
    const draftId = aiJobDraftId(job, 'screen')

    const output = (
      draft: Pick<AiDraftRecord, 'id' | 'versionId' | 'name' | 'hostSubdomain'>,
      load?: AiLoadEstimate | null,
      note?: string | null,
    ): AiJobOutput => ({
      resource: 'screen',
      id: draft.id,
      versionId: draft.versionId,
      hostId,
      hostSubdomain: draft.hostSubdomain,
      label: draft.name,
      ...(load ? { load } : {}),
      ...(note ? { note } : {}),
      // Rule 10: a navigation entry travels with the page as a proposal, for
      // the member to add once the page is live; no menu is written.
      ...(screen.nav ? { proposal: { navigation: { label: name, slug } } } : {}),
    })

    const [inventory, orgSnapshot, written] = await Promise.all([
      readInventory(job.orgId, hostId, { firestore }),
      firestore.collection('orgs').doc(job.orgId).get(),
      readAiDraft(firestore, { kind: 'screen', hostId, id: draftId }),
    ])
    const org = (orgSnapshot.data() ?? null) as Partial<AglynOrgBilling> | null
    if (written?.deleted) return { ...aiUnspentOutcome(model), failure: AI_JOB_PAGE_DELETED_COPY }
    // A record template's copy binds its dataset's fields, and its draft says
    // where the member saves the binding (AGL-3475).
    const record = aiPageRecordTemplate(screen.record, inventory, plan)
    const recordNote = record ? aiPageRecordNote(record) : null

    // A page job's plan starts from a copy of a screen the site has (rule
    // 15): the copy is the draft — unrouted, as every copy is — and nothing
    // is generated.
    // Only a page is a page's start: a collection entry template's copy stays
    // a template, so a plan naming one builds the page instead.
    // A copy shows what its SOURCE shows, and this branch generates nothing.
    // So if the source cannot already show what the plan promised, copying it
    // can only produce a page that breaks the promise — the refusal below
    // would be certain before the copy was ever minted. Read the source and
    // build instead, rather than leave the member a page they must throw away
    // and a Try again that can only copy the same thing (AGL-3024).
    // Only a source we could READ and found short diverts: one we cannot read
    // is one we cannot judge, and the review after the copy still answers for
    // that. A short source carries findings; an unreadable one carries none.
    // A copy of the starter home page is never a page the job built
    // (AGL-3596): the site's own placeholder is replaced by a page generated
    // from the plan, so a plan that names it as a start builds instead.
    const copiesStarter = Boolean(
      screen.duplicateOf &&
        inventory.screens.some((row) => row.id === screen.duplicateOf && row.replaceable),
    )
    // A page a build or a site makes (every one designed in the layout
    // language) counts as built only once its plan's sections are in it,
    // under the ids this step writes them by (AGL-3596). A copy holds its
    // source's sections under the source's ids, so it never counts: a build
    // that copied "Our Story" for its About page failed the page and left the
    // copy behind (AGL-3832). Such a page is generated from its plan, its
    // prompt shown the words of the page it starts from (`aiPageStartPage`).
    const generatedWhole = aiJobUsesLayoutLanguage(job)
    const sourceReview =
      !written && screen.duplicateOf && !copiesStarter && !generatedWhole
        ? await aiCopiedPageReview(firestore, { hostId, id: screen.duplicateOf, name, screen })
        : null
    const sourceShort = Boolean(sourceReview?.findings.length)
    if (
      !written &&
      !sourceShort &&
      !copiesStarter &&
      !generatedWhole &&
      screen.duplicateOf &&
      inventory.screens.some((row) => row.id === screen.duplicateOf && !row.template)
    ) {
      const copy = await duplicate('screen', {
        orgId: job.orgId,
        hostId,
        sourceId: screen.duplicateOf,
        name,
        uid: job.createdBy,
        org: org as Record<string, unknown> | null,
        // A copy core mints is written under core's id, never `draftId`, so
        // `written` above cannot find it and this branch would fire on every
        // pass — and the pass after a refused copy is the common one, since
        // the review below offers to try again. The job's recorded id is the
        // claim, so a second pass replays the one copy instead of leaving
        // another orphan screen behind it (AGL-3024).
        attemptKey: draftId,
      })
      if (copy.ok) {
        // A copy is not a build (AGL-3024). Nothing is generated here, so
        // whatever the plan promised BEYOND the source is in the draft only
        // if the source already had it, and no model is left to answer for
        // the difference — the copy itself has to.
        const review = await aiCopiedPageReview(firestore, { hostId, id: copy.id, name, screen })
        if (review) return aiUnspentOutcome(model, { review })
        const hostSubdomain = await aiSiteSubdomain(firestore, hostId)
        return aiUnspentOutcome(model, {
          outputs: [output({ id: copy.id, versionId: copy.versionId, name: copy.name, hostSubdomain }, null, recordNote)],
        })
      }
      if (copy.ok === false && copy.status === 403) {
        return aiUnspentOutcome(model, { review: aiLimitReview(copy.error) })
      }
    }

    const stored = written ? await readAiDraftNodes(firestore, { kind: 'screen', hostId, id: draftId }) : null
    if (written && !stored) return { ...aiUnspentOutcome(model), failure: AI_JOB_PAGE_DELETED_COPY }
    let page = stored?.nodes ?? aiEmptyPage()
    const index = sectionIds.findIndex((id) => !(id in page))
    // A workspace whose component allowance is finite — Free's one — draws
    // its repeats inline, and every pass is held to the rules that way
    // (AGL-3030, AGL-3615). A form is a saved one placed by id on every plan,
    // or none (AGL-3596).
    const reusableComponents = aiBuildsWithComponents(org)
    // A link may take a visitor to a section of this page, by its name in the plan (AGL-3097).
    const sections = screen.sections.map((section) => section.name)
    // A third-party player the confirmed plan lists for this page is the only one it may embed (AGL-3433).
    const embeds = aiPlanEmbedsFor(plan, { slug: screen.slug })
    // The site's other pages a link may go to, built or minted on a guided
    // start's plan, and the one a link that names none can only mean (AGL-3596).
    // A page brought in links every page its import plans (AGL-4107), each by
    // the id its draft is written under, which a visitor reaches once it is live.
    const planned = [...aiLayoutSitePages(job.inputs), ...aiSiteImportLinkablePages(imported)]
    const { linkablePages, linkTarget } = aiPageLinkablePages(inventory, planned, [screen.id, draftId])
    // A page unit of a guided start or a build is designed in the layout
    // language and compiled (AGL-3660); a record template keeps the raw tree,
    // since its copy binds fields the language does not name.
    const language = aiJobUsesLayoutLanguage(job) && !record
    const checked = {
      ...aiPageCheckContext(inventory, {
        reusableComponents,
        sections,
        embeds,
        recordTokens: aiPageRecordTokens(record),
        linkablePages,
      }),
      // The last pass holds a compiled page to what its own check did: the
      // design's picture cards are the compiler's, not a block rule 1 asks a
      // component of (AGL-3660). Without it, a Pro store's Shop page passed
      // its check and was refused at the last pass (live run, 2026-10-09).
      ...(language ? { codeBuilt: true, repeatsCompiled: true } : {}),
      // A page brought in word for word is its owner's own words (AGL-4084), checked as such.
      ...(language && imported ? { ownWords: true } : {}),
    }
    // And a post's card in a section listing the blog links its post and shows
    // its cover by the tokens the page fills per post (AGL-3676), as its check admitted.
    const context = language
      ? aiLayoutListingContext(checked, aiLayoutPageTargets({ job, inventory, own: [screen.id, draftId] }))
      : checked

    // ── The last pass: the whole page, its listing, and the draft reported ──
    // A page in the layout language is written whole by one pass (AGL-3660),
    // so once written it is complete: a planned section missing from it was
    // taken out by its last answer, never one still to build (AGL-3771).
    if ((index === -1 || language) && written) {
      // An attribute a rule has one answer for is settled on the stored page
      // and stored (AGL-3660): this pass asks no model, so a page refused
      // here for one would be refused the same way on every Try again. A
      // Portfolio page whose opening photos all loaded eagerly was (2026-10-10).
      // And a link sent home for nothing is sent to the site's form, or left out (AGL-3729),
      // and an item of a list that shows only placeholders is taken out where the list keeps a real one (AGL-3827).
      // And the site's entrance motion is written on a page built a section at
      // a time, as on one built whole (AGL-3838); a page that already moves —
      // by this pass or by its author — comes back as it is, and is not written.
      const motion = aiLayoutMotionSiteOf(job, screen.slug)
      // A link that goes nowhere is settled as the check below reads it, with every section built (AGL-4076).
      // A redesign plans its own sections (AGL-4152): any of them may be scrolled to, past its source's count.
      const scrollIds = imported?.generative ? Array.from({ length: Math.max(sectionIds.length, AI_SITE_IMPORT_MAX_SECTIONS) }, (_, at) => aiPageSectionNodeId(job.$id, at)) : sectionIds
      const links = { ...context, scrollTargetIds: scrollIds, ownScreenIds: [screen.id, draftId] }
      const settle = <T extends AiDoctrineTree>(tree: T): T => {
        const settled = aiSettleUnrelatedScreenLinks(
          aiSettlePlaceholderItems(aiSettleMechanicalRules(tree, 'page', links), 'page', context),
          'page',
          {
            ...context,
            ownScreenIds: [screen.id, draftId],
          },
        )
        const moved = aiWithSiteMotion(settled.nodes, motion, { sectionIds: scrollIds })
        return moved === settled.nodes ? settled : { ...settled, nodes: moved }
      }
      const settled = settle({ rootId: CANVAS_ROOT_ELEMENT_ID, nodes: page as unknown as AiDoctrineTree['nodes'] })
      if (settled.nodes !== (page as unknown as AiDoctrineTree['nodes'])) {
        // Never written once the job is canceled (AGL-3616).
        throwIfAiJobCanceled(signal)
        const update = await updateAiDraftNodes(firestore, {
          kind: 'screen',
          hostId,
          id: draftId,
          actor: aiJobContentActor(job),
          now,
          update: (nodes) => {
            const tree = { rootId: CANVAS_ROOT_ELEMENT_ID, nodes: nodes as unknown as AiDoctrineTree['nodes'] }
            const next = settle(tree)
            return next === tree ? null : (next.nodes as unknown as typeof nodes)
          },
        })
        if (update.ok === false) return { ...aiUnspentOutcome(model), failure: AI_JOB_PAGE_DELETED_COPY }
        page = settled.nodes as unknown as typeof page
      }
      // A link the page carries to one of its sections goes there, now every section is built.
      const report = validateAiDoctrineTree({ rootId: CANVAS_ROOT_ELEMENT_ID, nodes: page }, 'page', {
        ...context,
        scrollTargetIds: scrollIds,
      })
      // The facts the brief did not give, on the page or in the defaults its components show (AGL-3056).
      const note =
        [
          aiBracketedFactsNote({
            tree: { rootId: CANVAS_ROOT_ELEMENT_ID, nodes: page as unknown as AiDoctrineTree['nodes'] },
            inventory,
          }),
          recordNote,
          // A section the last answer could not fill was left out, and the page says which (AGL-3771).
          // A redesign's sections are its own: none of its source's is left out by not being one of them (AGL-4152).
          language && !imported?.generative ? aiLayoutLeftOutNote(screen, sectionIds, page as unknown as Record<string, unknown>) : null,
        ]
          .filter(Boolean)
          .join(' ') || null
      // The page's own draft, reported once however many times the last pass
      // runs (AGL-3143): a refused pass reports it and a later one that
      // passes does not report it twice.
      const reported = outputs.some((entry) => entry.resource === 'screen' && entry.id === draftId)
      const reports = reported ? [] : [output(written, report.load, note)]
      if (report.violations.length) {
        // The check mints its own ids; the review names the nodes by the ids the draft stores them under.
        const storedIds = report.tree?.sourceIds ?? {}
        const violations = report.violations.map((violation) =>
          violation.nodeIds ? { ...violation, nodeIds: aiModelNodeIds(violation.nodeIds, storedIds) } : violation,
        )
        // THE DRAFT TRAVELS WITH THE REFUSAL (AGL-3143). Every other review
        // parks on a model's answer, so trying again asks the model again and
        // can come back different. This one reads the STORED page and spends
        // nothing, so trying again refuses the same page for the same reasons
        // forever — and a job parked here having reported no output names no
        // draft at all, which leaves the member nowhere to mend the nodes the
        // findings name and no way to finish the job from the console. The
        // draft is reported now instead, and the job still parks: what the
        // review names is mended in the draft, and the next pass then passes.
        return aiUnspentOutcome(model, {
          outputs: reports,
          review: aiDoctrineReview(
            {
              message: aiDoctrineNeedsInputMessage(violations),
              violations,
              answer: { tree: { rootId: CANVAS_ROOT_ELEMENT_ID, nodes: page } },
            },
            { page: true, then: AI_JOB_PAGE_REFUSED_DRAFT_COPY },
          ),
        })
      }
      let spent: AiJobStepOutcome = aiUnspentOutcome(model)
      if (!written.seo?.title?.trim() || !written.seo?.description?.trim()) {
        const seoModel = modelFor?.('job.seo') ?? aiModelForStep('job.seo')
        // The plan's own listing, held to the editor's guidance, when the
        // listing cannot be written inside this pass's time on the model the
        // job runs. A page brought in keeps its source's title and description
        // word for word (AGL-4107): never clipped, never rewritten.
        let values = imported
          ? aiImportedPageListing(screen)
          : {
              title: aiClipAtWord(screen.seoTitle, SCREEN_SEO_TEXT_GUIDANCE.title, plan.language),
              description: aiClipAtWord(screen.seoDescription, SCREEN_SEO_TEXT_GUIDANCE.description, plan.language),
            }
        // Only what the source does not say is written: a page brought in with
        // its own title and description asks for no listing at all.
        const owed = !imported || aiImportedPageListingOwed(values)
        if (
          owed &&
          // A listing is written from the page's own text, with no inventory
          // and so no lookup round.
          aiGenerationWorstCaseMs({ maxTokens: AI_SEO_FIELDS_MAX_TOKENS, model: seoModel, lookups: 0 }) <=
          AI_JOB_PAGE_STEP_MINIMUM_MS
        ) {
          const host = await firestore.collection('hosts').doc(hostId).get()
          const result = await seoFields({
            subject: { kind: 'screen', name, path: screenRoutePathToUrl(slug || SCREEN_ROOT_PATH) },
            brand: siteNameOf(host),
            // What the site is and who it is for (AGL-2918). The page's own
            // Markdown says what the page is about and cannot say who it was
            // written for, so the listing borrows the two answers the job was
            // started from — the scaffold's derived page job carries them,
            // and a page job started from the Screens page carries neither.
            site: aiSiteWords(job.inputs),
            text: buildPageMarkdown({ nodes: page as never, rootId: CANVAS_ROOT_ELEMENT_ID }),
            fields: ['title', 'description'],
            // Other screens by name only: their own listings are their content.
            otherTitles: inventory.screens.map((row) => row.name),
            model: seoModel,
            ...(signal ? { signal } : {}),
          })
          spent = { ...spent, ...aiGenerationSpent(result) }
          if (result.status === 'ok') {
            // A written field that shows a placeholder keeps the plan's, which
            // the plan's own check already held to rule 14 (AGL-3827).
            const usable = (text: string | null | undefined): string =>
              text?.trim() && !aiHasPlaceholderToken(text) ? text.trim() : ''
            values = imported
              ? aiImportedPageListing(screen, { title: usable(result.value.title), description: usable(result.value.description) })
              : {
                  title: usable(result.value.title) || values.title,
                  description: usable(result.value.description) || values.description,
                }
          }
        }
        // Never written once the job is canceled (AGL-3616).
        throwIfAiJobCanceled(signal)
        await writeAiDraftScreenSeo(firestore, { hostId, id: draftId, seo: values, actor: aiJobContentActor(job), now })
      }
      return { ...spent, outputs: reports }
    }

    // ── A section pass ──
    if (!written) {
      const allowance = await aiDraftAllowanceRefusal(firestore, { kind: 'screen', hostId, org })
      if (allowance) return aiUnspentOutcome(model, { review: aiLimitReview(allowance) })
    }
    if (language) {
      // ── The whole page in one answer, in the layout language ──
      const targets = aiLayoutPageTargets({ job, inventory, own: [screen.id, draftId] })
      const startsFrom = await aiPageStartPage(firestore, { hostId, screen, inventory })
      const result = await aiRunLayoutPage({
        job,
        plan,
        screen,
        sectionIds,
        targets,
        context,
        reusableComponents,
        inventory,
        model,
        startsFrom,
        ...(signal ? { signal } : {}),
      })
      const spent = aiGenerationSpent(result)
      if (result.status === 'refused') return { ...spent, refused: true }
      if (result.status === 'needs_input') return { ...spent, review: aiDoctrineReview(result) }
      // The compiler leaves each picture slot empty; a photo the site serves
      // itself fills it here, after the page is checked (AGL-3660): a stock
      // photo copied into the site's library where the deployment has a
      // library, else a starter photo. No AI credits; never fails the job.
      const sectionNames = screen.sections.map((section) => section.name)
      const seed = `${aiOriginJobId(job)}:${screen.id ?? screen.slug}`
      // A photo another page of the job already shows is not placed here, and
      // is what a picture the library fails takes before any starter (AGL-3988).
      const { avoid, photos: jobPhotos } = await aiJobPlacedPhotos(firestore, { hostId, job, draftId })
      const photoWords = aiStockPhotoWordsOf(job)
      // The pictures left on a starter, which a site start's late photo pass fills (AGL-3988).
      const latePass = job.inputs?.[AI_STOCK_PHOTO_LATE_PASS_INPUT] === true
      let starters: AiSiteStarterSlot[] = []
      // A redesign's slots fill from the source's own photos it left off, then stock, then a picture generated where its owner switched them on (AGL-4152).
      const redesigned = imported?.generative && result.value.redesign?.status === 'redesigned' ? result.value.redesign : null
      const pictureTally = aiSiteImportPictureTally()
      const redesignPhotoSource = (siteSource: AiLayoutPictureSource | null): AiLayoutPictureSource | null => {
        const unplaced = new Set(redesigned?.pictures?.unplaced ?? [])
        // A walled workspace with too little left takes no picture, as the Media door tells it.
        const quota = stepContext.reservation ? publicAssistQuota(stepContext.reservation).credits : null
        const walled = !!quota && assistBandRefuses(org)
        return aiSiteImportPictureSource({
          photos: [...(imported?.photos ?? []).filter((photo) => !!photo.from && unplaced.has(photo.from)), ...(imported?.sitePhotos ?? [])],
          next: siteSource
            ? async (slots, report) => {
                const found = await siteSource(slots, report)
                pictureTally.stock += found.filter((photo) => photo?.src).length
                return found
              }
            : null,
          make: imported?.generatedPictures
            ? (deps.pictureMaker ?? aiSiteImportPictureMaker)({ provider: deps.imageProvider ? deps.imageProvider() : vertexImageProvider, ingest: (deps.ingest ?? pluginMediaIngest)(), firestore, orgId: job.orgId, hostId, uid: job.createdBy, about: aiSiteWords(job.inputs).about, ...(walled ? { roomFor: (credits: number) => (quota?.remaining ?? 0) >= credits } : {}) })
            : null,
          nodes: result.value.nodes,
          tally: pictureTally,
        })
      }
      const placed = await aiResolveLayoutPictures(result.value.nodes, {
        rootId: CANVAS_ROOT_ELEMENT_ID,
        // A redesign's sections are its own, past its source's count (AGL-4152).
        sectionIds: redesigned?.names ? redesigned.names.map((_, at) => sectionIds[at] ?? aiPageSectionNodeId(job.$id, at)) : sectionIds,
        sectionNames: redesigned?.names ?? sectionNames,
        seed,
        ...(jobPhotos.length ? { jobPhotos } : {}),
        ...(photoWords.language ? { language: photoWords.language } : {}),
        ...(latePass
          ? {
              onStarters: (slots: AiSiteStarterSlot[]) => {
                starters = slots
              },
            }
          : {}),
        // The owner's own photos first (AGL-3957), the stock library for the rest.
        source: (redesigned ? redesignPhotoSource : (own: AiLayoutPictureSource | null) => own)(
          (deps.stockPhotos ?? aiLayoutSitePhotoSource)({
            hostId,
            uid: job.createdBy,
            seed,
            // A redesign's site is what its plan says it is, and its stock is searched only where that names a world (AGL-4152).
            business: aiSiteWords(job.inputs).about || (redesigned ? (imported?.plan?.site.what ?? '') : ''),
            ...(redesigned ? { worldOnly: true } : {}),
            ...photoWords,
            sectionNames,
            jobId: aiOriginJobId(job),
            ...(avoid.length ? { avoid } : {}),
            // A page brought in from the owner's site places its own pictures first (AGL-3976); a redesign has placed them already.
            pagePhotos: redesigned ? [] : aiLayoutPagePhotosOf(job.inputs),
            ...(signal ? { signal } : {}),
          }),
        ),
      })
      // A redesign's last word, once its pictures are placed or dropped (AGL-4152): a row of cards one of whose
      // pictures could not be found shows none, and a section left with only its heading goes.
      const pictured = redesigned ? aiSiteImportFinishedPage(placed, { jobId: job.$id, slug }) : placed
      if (!written) {
        // Never written once the job is canceled (AGL-3616).
        throwIfAiJobCanceled(signal)
        const draft = await writeAiDraft(firestore, {
          kind: 'screen',
          hostId,
          id: draftId,
          uid: job.createdBy,
          actor: aiJobContentActor(job),
          org,
          name,
          nodes: pictured,
          slug,
          layoutId: aiPageDraftLayoutId(screen, inventory),
          aiJobId: aiOriginJobId(job),
          now,
        })
        if (draft.ok === false) {
          if (draft.status === 404) throw new Error(`site ${hostId} vanished while its page was generated`)
          return { ...spent, review: aiLimitReview(draft.error) }
        }
      } else {
        // A draft written by an earlier, interrupted pass is replaced whole.
        // Never written once the job is canceled (AGL-3616).
        throwIfAiJobCanceled(signal)
        const update = await updateAiDraftNodes(firestore, {
          kind: 'screen',
          hostId,
          id: draftId,
          actor: aiJobContentActor(job),
          now,
          update: () => pictured,
        })
        if (update.ok === false) return { ...spent, failure: AI_JOB_PAGE_DELETED_COPY }
      }
      // Which of its pictures took a starter, by its draft: none clears what an earlier pass said.
      return {
        ...spent,
        continue: true,
        ...(latePass ? { sitePhotos: { pages: [{ screen: draftId, slots: starters }], lists: [] } } : {}),
        // How a page brought in under Also improve my wording came out, for its row (AGL-4152).
        ...(result.value.words ? { wording: result.value.words } : {}),
        // How a generative Improve it came out, for its row (AGL-4152), its pictures as they were filled.
        ...(result.value.redesign
          ? {
              redesign: {
                status: result.value.redesign.status,
                added: result.value.redesign.added,
                pictures: redesigned?.pictures ? aiSiteImportPagePicturesOf(redesigned.pictures, pictureTally) : result.value.redesign.pictures,
                ...(result.value.redesign.missed?.length ? { missed: result.value.redesign.missed } : {}),
                ...(result.value.redesign.why?.length ? { why: result.value.redesign.why } : {}),
              },
            }
          : {}),
        // What its generated pictures cost: on the row as credits, already on the meter on their own line.
        ...(pictureTally.generatedUsd ? { estCostUsd: spent.estCostUsd + pictureTally.generatedUsd } : {}),
      }
    }
    const maxTokens = aiJobPageSectionMaxTokens(model)
    const maxElements = aiJobPageSectionMaxElements(maxTokens)
    const result = await runValidatedGeneration<AiPageSection>('page-section', {
      step: 'job.page',
      model,
      instructions: AI_JOB_PAGE_INSTRUCTIONS,
      inventory,
      messages: [
        {
          role: 'user',
          content: aiPageSectionPrompt({ job, plan, screen, index, maxElements, reusableComponents, record, linkablePages }),
        },
      ],
      tool: AI_PAGE_SECTION_TOOL,
      maxTokens,
      // A section cut off at its ceiling is asked for smaller, and a member
      // whose section still does not fit reads that it was too large (AGL-3042).
      cutOff: { noun: 'section', smaller: aiPageSectionSmaller({ maxElements, reusableComponents }) },
      thinking: 'off',
      check: aiPageSectionCheck({
        page,
        sectionIds,
        index,
        context,
        section: screen.sections[index],
        inventory,
        linkTarget,
      }),
      ...(signal ? { signal } : {}),
    })
    const spent = aiGenerationSpent(result)
    if (result.status === 'refused') return { ...spent, refused: true }
    if (result.status === 'needs_input') return { ...spent, review: aiDoctrineReview(result, { page: true }) }
    // A record template's page leads with each record's own photo (AGL-3616).
    const section = aiPageSectionWithRecordImage(result.value, page, record)

    if (!written) {
      // Never written once the job is canceled (AGL-3616).
      throwIfAiJobCanceled(signal)
      const draft = await writeAiDraft(firestore, {
        kind: 'screen',
        hostId,
        id: draftId,
        uid: job.createdBy,
        actor: aiJobContentActor(job),
        org,
        name,
        nodes: aiPageWithSection(aiEmptyPage(), section, sectionIds),
        slug,
        layoutId: aiPageDraftLayoutId(screen, inventory),
        aiJobId: aiOriginJobId(job),
        now,
      })
      if (draft.ok === false) {
        if (draft.status === 404) throw new Error(`site ${hostId} vanished while its page was generated`)
        return { ...spent, review: aiLimitReview(draft.error) }
      }
    } else {
      // Never written once the job is canceled (AGL-3616).
      throwIfAiJobCanceled(signal)
      const update = await updateAiDraftNodes(firestore, {
        kind: 'screen',
        hostId,
        id: draftId,
        actor: aiJobContentActor(job),
        now,
        // A pass run again after its write finds its section and changes nothing.
        update: (nodes) =>
          section.rootId in nodes ? null : aiPageWithSection(nodes, section, sectionIds),
      })
      if (update.ok === false) return { ...spent, failure: AI_JOB_PAGE_DELETED_COPY }
    }
    return { ...spent, continue: true }
  }
}

export const runAiJobPageStep = createAiJobPageStep()

/**
 * Registers the page step with the least time a section pass needs and the
 * time its next pass needs, the passes a page with its creations may take, and
 * the check a page job passes when it is created or its plan is confirmed.
 */
export function registerAiPageJob(): void {
  registerAiJobStep('page', runAiJobPageStep, {
    minimumMs: AI_JOB_PAGE_STEP_MINIMUM_MS,
    minimumMsFor: aiPageJobRunMinimumMs,
  })
  registerAiJobStepPasses('page', AI_JOB_PAGE_MAX_PASSES)
  registerAiJobAdmission('page', aiPageJobAdmission)
}

/**
 * A redesigned page as it is written (AGL-4152), after its pictures: each row
 * of cards with a picture on every card or on none, and no section after the
 * first left with only its heading, each one taken out named in the log.
 */
export function aiSiteImportFinishedPage(nodes: NodesMap, at: { jobId: string; slug: string }): NodesMap {
  const even = aiLayoutEvenCardPictures(nodes)
  const { nodes: filled, dropped } = aiLayoutWithoutHollowSections(even.nodes, CANVAS_ROOT_ELEMENT_ID)
  if (even.evened || dropped.length) console.info('ai imported page: its finished page mended', { jobId: at.jobId, slug: at.slug, rowsEvened: even.evened, dropped })
  return filled
}
