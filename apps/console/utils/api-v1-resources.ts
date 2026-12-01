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
 * Resource handlers for the customer REST API v1 (AGL-618). All data is
 * org-scoped from the authenticated key (see api-v1.ts). Sites, their
 * publishing and the media library are the platform's resources. A resource
 * a plugin models — the data plugin's datasets and their records, the CRM's
 * contacts, deals and the rest, and under a site the forms plugin's
 * submissions and the commerce plugin's orders and products — is served by
 * that plugin, found through the `/v1` resource registry (`dispatchResource`,
 * `handleSites`).
 */
import { mediaFilterKeys } from '@aglyn/aglyn/app-utils/media-metadata'
import { contentActorFromActivity } from '@aglyn/aglyn/app-utils/content-write-stamp'
import { MEDIA_CDN_ROUTE } from '@aglyn/aglyn/app-utils/media-ref'
import {
  API_BILLING_UNIT_BYTES,
  checkApiRequestQuota,
  checkDataStorageQuota,
  checkEntitlement,
  checkQuota,
  createResourceUid,
  defaultScopeForNewResource,
  inspectUploadBytes,
  isBlockedSubdomain,
  readImageDimensions,
  screenRoutePathToUrl,
  SUBDOMAIN_PATTERN,
} from '@aglyn/aglyn/server'
import {
  ApiErrors,
  apiJson,
  consumeRateLimit,
  decodeCursor,
  encodeCursor,
  firebaseAdmin,
  generateMediaVariants,
  getMediaQuarantine,
  mediaOriginalWantsDisplayCopy,
  mediaVariantDocFields,
  listResponse,
  memberHasOrgPermission,
  optimizeMediaOriginal,
  resolveOrgMembership,
  uploadedOriginalQuarantineKeys,
  parseLimit,
} from '@aglyn/tenant-data-admin'
import { runPluginDeclarationsRepair } from '@aglyn/aglyn/plugin-manager/plugin-declarations-repair'
// The registry's leaf: a resource a plugin serves is found here (AGL-3080).
import {
  type ApiV1Resource,
  apiV1Resource,
  apiV1Resources,
  apiV1SiteResource,
  apiV1SiteResources,
  describeApiV1Resources,
  readApiV1UsageFigures,
} from '@aglyn/tenant-data-admin/server/api-v1-resources'
import type { ApiV1ResourceDescription } from '@aglyn/tenant-data-admin/server/api-v1-description'
import {
  handleSiteBusiness,
  handleSitePages,
  handleSiteSeo,
} from '@aglyn/tenant-data-admin/server/api-v1-site-settings'
import { handleSiteTemplates } from '@aglyn/tenant-data-admin/server/api-v1-site-templates'
import {
  commitPagePublishes,
  type PagePublishEntry,
  type PagePublishListFailure,
  type PagePublishListRefusal,
  precheckPagePublishes,
  readPagePublishBody,
} from '@aglyn/tenant-data-admin/server/page-publish'
import {
  admitNamedSite,
  apiActorFields,
  apiActorLabel,
  isConnectedAppContext,
  requireSitePermission,
  usageBand,
} from '@aglyn/tenant-data-admin/server/api-v1-kit'
import { createHash, randomUUID } from 'crypto'
import { Timestamp } from 'firebase-admin/firestore'
import { type ApiV1Context, apiUsageMonth, requireScope } from './api-v1'
import { announceNewSite } from '../app/api/_lib/growth-announcements'
import {
  claimWrite,
  orgOwnsHost,
  paginate,
  readJsonBody,
  serialize,
} from './api-v1/shared'
import {
  directUploadMaxBytes,
  isAllowedUploadType,
  isImageUploadType,
  isVideoUploadType,
  normalizeUploadContentType,
  requiresFileUploadEntitlement,
  UPLOAD_TYPES_MESSAGE,
  VIDEO_UPLOADS_PAUSED_CODE,
  VIDEO_UPLOADS_PAUSED_MESSAGE,
} from './media-upload-limits'
import { AUDIO_RIGHTS_FIELD, audioRightsVerdict, MEDIA_UPLOAD_PURPOSE_FIELD } from './media-audio-rights'
import {
  isSvgUploadType,
  sanitizeSvgBuffer,
} from '@aglyn/aglyn/app-utils/sanitize-svg'
import { resolveOrgMediaBand } from './server/media-storage-band'
import { videoUploadsOpenForOrg } from './server/video-uploads'
import { scheduleMediaDeliveryCopies } from './server/media-delivery-copies'
import { folderStoragePath, mediaCdnPathCreateField } from './server/media-scope'
import { embeddedMetadataAtIngress } from './server/media-embedded'
import { resolveUploadCompression } from '@aglyn/aglyn/app-utils/media-upload-compression'
import { mediaEmbeddedPublicView } from '@aglyn/aglyn/app-utils/media-embedded-fields'
import {
  claimHostForOrg,
  findSubdomainConflict,
} from './server/provision-host'
import { postTenantRevalidate } from './server/tenant-revalidate'
import { pluginLivePaths } from '@aglyn/aglyn/plugin-manager/plugin-live-paths'
import { mediaStorageGate, scopeBillsStorageOverage } from './storage-overage'

// ── Sites & form submissions ────────────────────────────────────────────────

/**
 * The only fields a `site` resource is made of, and the projection every
 * host-document read behind it carries. Built from the same list the view
 * reads so a field cannot be added to one and forgotten in the other — a
 * projection missing a field renders it `null` rather than failing, which
 * is the kind of omission a test has to be looking for to catch.
 *
 * The host document is the largest in the product and most of it is theme
 * and routing data no API consumer asked for, so the list read below sends
 * bytes proportional to the page size only through these three names.
 */
const SITE_VIEW_FIELDS = ['displayName', 'subdomain', 'cname'] as const

function siteView(hostId: string, data: FirebaseFirestore.DocumentData | undefined) {
  return {
    id: hostId,
    object: 'site',
    displayName: data?.[SITE_VIEW_FIELDS[0]] ?? null,
    subdomain: data?.[SITE_VIEW_FIELDS[1]] ?? null,
    domain: data?.[SITE_VIEW_FIELDS[2]] ?? null,
  }
}

/**
 * The host documents behind one page of `/v1/sites`, in the order asked for.
 *
 * `Promise.all(ids.map((id) => …doc(id).get()))` is one BatchGetDocuments
 * per site — `DocumentReference.get()` is `getAll([ref])` — so a
 * `?limit=100` list was 100 round trips and 100 whole host documents for
 * three fields each. `getAll` is one round trip for the whole page.
 *
 * Snapshots are paired back by document id and the page is rebuilt in the
 * order it was ASKED for, rather than trusting the order they arrive in: a
 * batch that came back permuted would otherwise hand every site its
 * neighbour's name, and the cursor is the last id of this array.
 */
async function siteViews(
  firestore: FirebaseFirestore.Firestore,
  hostIds: string[],
) {
  // `getAll` requires at least one reference; an empty page is not an error.
  if (!hostIds.length) return []
  const snapshots = await firestore.getAll(
    ...hostIds.map((id) => firestore.collection('hosts').doc(id)),
    { fieldMask: [...SITE_VIEW_FIELDS] },
  )
  const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]))
  return hostIds.map((id) => siteView(id, byId.get(id)?.data()))
}

/**
 * The per-ORG hourly ceiling on site creation over /v1 (AGL-2465).
 *
 * The console route already limits creates per uid and per IP (AGL-1968),
 * because `*.aglyn.app` is one global namespace and a subdomain someone squats
 * is gone for everybody. An API key has neither a uid nor a stable IP, so the
 * budget is keyed on the ORG — the thing a key actually belongs to, and the
 * thing the `hostLimit` quota is already counted against. Minting ten keys
 * therefore does not multiply the name-grab rate.
 *
 * Generous against real use and fatal to a sweep: an agency onboarding clients
 * does this once per client. The `hostLimit` quota below still bounds how many
 * sites an org may HOLD; this bounds how fast it may try.
 */
export const SITE_CREATE_LIMIT_PER_HOUR = 10
export const SITE_CREATE_WINDOW_MS = 60 * 60 * 1000

/**
 * `POST /v1/sites` — provision a site (AGL-2465).
 *
 * Ordering is scope, then validation, then claim, then budget, then work, and
 * every step of it is load-bearing:
 *
 * - **Scope and ownership first.** A refusal must never consume the budget,
 *   or an unauthorized caller can spend the org's own create allowance from
 *   outside it (AGL-2462's argument for `handlePublish`).
 * - **Deterministic 400s ABOVE the claim**, as `createRecord` and
 *   `createContact` argue: a broken payload must not take the key at all, so
 *   an integrator fixes the body and retries with the SAME key.
 * - **Conditional refusals BELOW it, each releasing the key** (AGL-2296). A
 *   taken subdomain clears when that site is renamed or deleted, and a quota
 *   refusal clears on upgrade — the retry that should finally succeed must
 *   not replay the refusal.
 *
 * The replay itself is what this endpoint exists for. `hosts/create` mints its
 * `hostId` with `createResourceUid()`, so a POST that succeeded server-side
 * but lost its response created a SECOND site on retry; the only thing
 * preventing it was accidental — the retry reused the same subdomain and 409'd
 * on uniqueness — and a client generating a subdomain per attempt lost even
 * that. Site creation is the most expensive object here to duplicate: a
 * `hostLimit` slot, a `hostIndex` write, and `syncOrgAuthProjections` across
 * every member of the org.
 *
 * `claim.record(200, view)` stores the response, so a replay returns the
 * ORIGINAL site — id included — from the stored body rather than a fresh read,
 * which is what makes it survive the site being renamed or deleted afterwards.
 * Stored as 200 while the fresh answer is 201, so a client can tell a replay
 * from a create.
 */
async function createSite(request: Request, ctx: ApiV1Context): Promise<Response> {
  const body = await readJsonBody(request)
  const displayName = String((body as never)?.['displayName'] ?? '')
    .trim()
    .slice(0, 80)
  const subdomain = String((body as never)?.['subdomain'] ?? '')
    .trim()
    .toLowerCase()

  const fields: Record<string, string> = {}
  if (!displayName) fields['displayName'] = 'Required.'
  if (!SUBDOMAIN_PATTERN.test(subdomain)) {
    fields['subdomain'] =
      'Must be 3-30 characters, lowercase letters, numbers and hyphens, and start with a letter or number.'
  } else if (isBlockedSubdomain(subdomain)) {
    fields['subdomain'] = 'That subdomain is reserved.'
  }
  if (Object.keys(fields).length > 0) {
    return ApiErrors.badRequest({
      message: 'Site failed validation',
      code: 'validation_failed',
      fields,
      headers: ctx.headers,
    })
  }

  const claimed = await claimWrite(
    ctx,
    '*',
    request.headers.get('Idempotency-Key'),
    'sites',
  )
  if ('replay' in claimed) return claimed.replay
  const { claim } = claimed

  try {
    const budget = await consumeRateLimit(`apiv1-site-create:${ctx.orgId}`, {
      limit: SITE_CREATE_LIMIT_PER_HOUR,
      windowMs: SITE_CREATE_WINDOW_MS,
    })
    if (!budget.allowed) {
      // Released: the budget refills, and the retry that should then succeed
      // must not replay a 429.
      await claim.release()
      return ApiErrors.rateLimited(
        Math.max(1, Math.ceil((budget.resetMs - Date.now()) / 1000)),
        ctx.headers,
      )
    }

    const conflict = await findSubdomainConflict(ctx.firestore, subdomain)
    if (conflict) {
      await claim.release()
      return ApiErrors.conflict({
        message: `That subdomain is taken. Available alternatives: ${conflict.suggestions.join(', ') || 'none'}`,
        code: 'subdomain_taken',
        headers: ctx.headers,
      })
    }

    const created = await claimHostForOrg({
      firestore: ctx.firestore,
      orgId: ctx.orgId,
      displayName,
      subdomain,
      org: ctx.org as never,
      // A program, not a person choosing (AGL-4049): the default starter, no
      // style, recorded as made through the API.
      start: 'api',
      actor: contentActorFromActivity({ uid: ctx.uid ?? 'api', ...apiActorFields(ctx) }),
    })
    // Lost the subdomain to a concurrent create between the pre-check above
    // and the transaction's commit (AGL-2465). Same 409 the pre-check answers,
    // and the key is released for the same reason: the caller picks another
    // name and retries, and a burnt key would replay the refusal forever.
    // Suggestions are computed here rather than carried out of the transaction
    // — the winner's name is now genuinely taken, so the ordinary lookup is
    // correct and this path is rare enough that the extra reads do not matter.
    if (!created.allowed && created.conflict === true) {
      await claim.release()
      const raced = await findSubdomainConflict(ctx.firestore, subdomain)
      return ApiErrors.conflict({
        message: `That subdomain is taken. Available alternatives: ${raced?.suggestions.join(', ') || 'none'}`,
        code: 'subdomain_taken',
        headers: ctx.headers,
      })
    }
    if (!created.allowed) {
      await claim.release()
      return ApiErrors.planRequired({
        message: `Site limit reached (${created.limit}). Upgrade the plan or add extra sites.`,
        code: 'site_quota',
        headers: ctx.headers,
      })
    }

    const view = siteView(created.hostId, {
      displayName,
      subdomain,
    } as never)
    await claim.record(200, view)
    // Told to staff like a console-made site (AGL-3491); never throws.
    await announceNewSite({
      hostId: created.hostId,
      displayName,
      subdomain,
      orgSlug: (ctx.org.slug as string | undefined) ?? null,
      // `Connected app Cursor` for a connection, never `API key Cursor`
      // (AGL-4225); the announcement keeps it from being read as a link.
      createdBy: apiActorLabel(ctx),
      // Only an app's self-chosen name is kept from becoming a link; a key's
      // name was typed by the organization and is shown as typed.
      createdByIsName: isConnectedAppContext(ctx),
      start: 'api',
    })
    return apiJson(view, { status: 201, headers: ctx.headers })
  } catch (error) {
    await claim.release()
    throw error
  }
}

async function handleSites(
  request: Request,
  ctx: ApiV1Context,
  segments: string[],
  url: URL,
): Promise<Response> {
  const [, hostId, sub] = segments

  if (!hostId) {
    // `sites:write` is checked BEFORE `sites:read`, matching
    // `handleScopedMedia` (AGL-900): a create-only key must not be told it
    // lacks the read scope it was never meant to hold.
    if (request.method === 'POST') {
      const deniedWrite = requireScope(ctx, 'sites:write')
      if (deniedWrite) return deniedWrite
      return createSite(request, ctx)
    }
    const denied = requireScope(ctx, 'sites:read')
    if (denied) return denied
    if (request.method !== 'GET') return ApiErrors.methodNotAllowed({ headers: ctx.headers })
    const hostIds = Object.keys((ctx.org.hosts ?? {}) as Record<string, unknown>).sort()
    const limit = parseLimit(url.searchParams.get('limit'))
    const cursor = decodeCursor(url.searchParams.get('cursor'))
    const start = cursor ? hostIds.findIndex((id) => id > cursor) : 0
    const page = hostIds.slice(start < 0 ? hostIds.length : start, (start < 0 ? hostIds.length : start) + limit)
    const nextCursor = start >= 0 && start + limit < hostIds.length ? encodeCursor(page[page.length - 1]) : null
    return listResponse(
      await siteViews(ctx.firestore, page),
      nextCursor,
      ctx.headers,
    )
  }


  if (!orgOwnsHost(ctx, hostId)) {
    return ApiErrors.notFound({ message: 'No such site', headers: ctx.headers })
  }

  /*
   * Everything that names a site is decided here, once, before any
   * sub-resource is dispatched (AGL-4235), by `admitNamedSite`, the one
   * implementation every resource that names a site elsewhere calls too:
   *
   * 1. The site document, read once. Read fresh rather than through a cached
   *    host reader, because the lock below is read off it, and a lock or a
   *    takedown must not be served stale.
   * 2. For a connected app, whether its person may see this site at all.
   *    Not a member answers exactly as a site the workspace does not own, so
   *    an app cannot learn a site exists by naming it — which is why this
   *    comes before the lock, whose 423 would say that it does.
   * 3. The SITE's own lock and takedown. The pipeline asks the workspace's
   *    and the person's, but had no site to give the verdict, so a site that
   *    was locked or taken down kept answering every site-scoped endpoint.
   *    The method decides, as it does in the pipeline.
   * 4. The snapshot rides on the context, so no handler reads it again.
   */
  const admitted = await admitNamedSite(ctx, request, hostId)
  if (!('snapshot' in admitted)) return admitted
  const { snapshot } = admitted
  const siteCtx: ApiV1Context = { ...ctx, site: { id: hostId, snapshot } }

  if (!sub) {
    const denied = requireScope(siteCtx, 'sites:read')
    if (denied) return denied
    if (request.method !== 'GET') return ApiErrors.methodNotAllowed({ headers: ctx.headers })
    return apiJson(siteView(hostId, snapshot.data()), { headers: ctx.headers })
  }

  if (sub === 'media')
    return handleScopedMedia(request, siteCtx, url, hostRef(ctx, hostId), {
      collection: 'hosts',
      base: `hosts/${hostId}`,
      hostId,
      cdnScope: hostId,
    })
  if (sub === 'publish') return handlePublish(request, siteCtx, hostId)
  // The site's search listing, pages and business details (AGL-4235): the
  // handlers are the data layer's, and ask their own scopes and permission.
  if (sub === 'seo') return handleSiteSeo(request, siteCtx)
  if (sub === 'business') return handleSiteBusiness(request, siteCtx)
  if (sub === 'pages') return handleSitePages(request, siteCtx, segments, url)
  // The page templates a new page can start from (AGL-4235), under
  // `components:read`.
  if (sub === 'templates') return handleSiteTemplates(request, siteCtx, segments, url)
  /*
   * A resource a plugin models under the site is the plugin's (AGL-3080) — a
   * site's orders and products, its form submissions. Asked only AFTER
   * `orgOwnsHost` above: ownership is decided here, once, for every
   * sub-resource, and a handler is never handed a site its key cannot reach.
   */
  const plugin = await pluginSiteResource(sub)
  if (plugin) return servePluginResource(plugin.resource, request, siteCtx, segments, url)
  // Kept below the sub-resources so an unknown one still 404s here.

  return ApiErrors.notFound({ message: 'Unknown endpoint', headers: ctx.headers })
}

// ── Publish ─────────────────────────────────────────────────────────────────

/**
 * How many publishes one SITE may spend an hour (AGL-2462).
 *
 * The budget is per host and not per key because it bounds WORK, not requests.
 * One call sends up to `MAX_PATHS` = 250 paths to the tenant, each dropping a
 * cache entry whose next render costs roughly 40 Firestore reads — so the
 * cheapest call in the API is also the most expensive one, and the two limits
 * are not the same unit. Keyed on the API key instead, an organization mints
 * ten keys and multiplies the fan-out by ten; keyed on the host, the ceiling
 * is a property of the site being republished and no number of keys moves it.
 *
 * ## The number
 *
 * 10 an hour. A publish is a human-scale event even when a machine triggers
 * it: an integration that finishes a nightly catalogue sync publishes once,
 * and one that publishes after every record write does not want this endpoint
 * at all — it wants the hour-long cache window it already has, which is still
 * underneath as the backstop and is why a `429` here delays a change rather
 * than losing it. Ten leaves room for a bad afternoon of manual retries and still
 * caps the worst case at 2,500 dropped pages per site per hour, against the
 * ~1.2M reads a minute the documented 120/min per-key limit would have
 * allowed on its own.
 *
 * DURABLE (`consumeRateLimit`), not the per-instance counter: this is a limit
 * with a consequence on another service, and a ceiling that moves with how
 * many instances happen to be warm would not be one.
 */
export const PUBLISH_LIMIT_PER_HOUR = 10

/** Window for {@link PUBLISH_LIMIT_PER_HOUR}. */
export const PUBLISH_WINDOW_MS = 60 * 60 * 1000

/**
 * `POST /v1/sites/{siteId}/publish` (AGL-2462) — the call that makes a write
 * visible.
 *
 * ## What was missing
 *
 * `POST /v1/datasets/{id}/records` wrote and called nothing else. What made a
 * live site show the new data was time, and only time: `getDatasets` is cached
 * for `DATASETS_TTL_SECONDS` (an hour) behind `tenantDataTag(hostId)`, and the
 * tenant catch-all page is `revalidate = 3600`. Time-based ISR is
 * stale-while-revalidate, so the visitor AFTER the window can still be served
 * the old copy and the change appears on the visit after that. An integration
 * could therefore own a site's data and never publish it — the cache expiring
 * is a side effect, not an operation the caller performed.
 *
 * ## The authorization, stated plainly
 *
 * The console path (`/api/screens/revalidate`) admits a user whose HOST role
 * `hostRoleCanWrite` accepts — every role the rules let write the site's
 * content — and 404s everyone else so a caller cannot learn a site exists. An
 * API key is an ORG credential with no uid, so there is no host role to read.
 * The same two questions are answered with the two facts a key does carry:
 *
 * 1. **May this credential publish at all?** `sites:publish`, which the
 *    organization's admin ticks when minting the key — a grant of its own,
 *    made once at mint time instead of per request, and never implied by a
 *    write scope (see its entry in `API_SCOPES` for why): a key without it
 *    cannot publish however much else it can read or write.
 * 2. **May it publish THIS site?** `orgOwnsHost`, the same predicate every
 *    other site sub-resource uses, and the analogue of passing `hostId` to
 *    `resolveOrgPermissions` so a scope over two sites cannot reach a third.
 *
 * The 404 posture is kept for the same reason the console route gives.
 *
 * ## Ordering
 *
 * Scope, then ownership, then the budget, then the work. The budget is spent
 * only by a caller who could actually have published, so a key without the
 * scope cannot burn a site's hourly allowance — a refusal that consumed the
 * budget would be a denial-of-service against the site's own operator, from
 * outside their organization's authorization.
 *
 * No `Idempotency-Key`: publishing twice lands the same state and returns the
 * same answer, exactly as `updateRecord` argues. The budget, not the key, is
 * what makes a retry loop safe.
 *
 * ## Given `pages` (AGL-4235)
 *
 * `{ "pages": [id, …] }` also makes those pages' drafts live, as the page
 * editor's Publish does, and gives a page with no address its address
 * (`page-publish.ts`). Scope, then the PUBLISHING permission for a connected
 * app, then every page checked with nothing written, then the budget, then
 * each page committed, then the refresh below. A retry is still safe: a page
 * whose draft went live has no draft left, and answers `unchanged`.
 */
async function handlePublish(
  request: Request,
  ctx: ApiV1Context,
  hostId: string,
): Promise<Response> {
  if (request.method !== 'POST') {
    return ApiErrors.methodNotAllowed({
      headers: { ...ctx.headers, Allow: 'POST' },
    })
  }
  const denied = requireScope(ctx, 'sites:publish')
  if (denied) return denied

  // An optional list of pages whose drafts go live (AGL-4235). No body, an
  // empty one, or one without `pages` is exactly the refresh below.
  const requested = readPagePublishBody(await request.text().catch(() => ''))
  if ('errors' in requested) {
    return ApiErrors.badRequest({
      message: 'The publish request failed validation',
      code: 'validation_failed',
      fields: requested.errors,
      headers: ctx.headers,
    })
  }
  const pageIds = requested.pages

  // The site router's read (AGL-4235); read here only if no router gave one.
  let snap = ctx.site?.id === hostId ? ctx.site.snapshot : await hostRef(ctx, hostId).get()
  const subdomain = String(snap.get('subdomain') ?? '').trim()
  if (!snap.exists || !subdomain) {
    return ApiErrors.notFound({ message: 'No such site', headers: ctx.headers })
  }
  // A connected app publishes only where its person may write the site's
  // content (AGL-4235), the roles the console's own publish route admits. An
  // API key is not asked; see the docblock above for what stands in for it.
  // Making a page's draft live is the console's Publish, which the `author`
  // role may not press, so a list asks for the publishing permission.
  const notPermitted = requireSitePermission(ctx, snap, pageIds ? 'site.publish' : 'site.edit')
  if (notPermitted) return notPermitted

  // Every page is checked before the budget is spent or anything is written.
  const pageInput = { hostId, orgId: ctx.orgId, org: ctx.org as { enabledPlugins?: string[] } }
  const checked = pageIds ? await precheckPagePublishes(ctx.firestore, { ...pageInput, pageIds }) : null
  if (checked && checked.ok === false) {
    return pagePublishRefusal(ctx, checked, { results: checked.pages })
  }
  const plans = checked && checked.ok === true ? checked.plans : null

  // Per-host hourly budget, ABOVE the fan-out and below the authorization.
  const rate = await consumeRateLimit(`apiv1-publish:${hostId}`, {
    limit: PUBLISH_LIMIT_PER_HOUR,
    windowMs: PUBLISH_WINDOW_MS,
  })
  if (!rate.allowed) {
    // The per-key `X-RateLimit-*` headers still ride along in `ctx.headers`;
    // they describe a different budget from the one that refused, so the
    // `Retry-After` is computed from THIS window and is the number to obey.
    return ApiErrors.rateLimited(
      Math.max(1, Math.ceil((rate.resetMs - Date.now()) / 1000)),
      ctx.headers,
    )
  }

  // The pages' drafts go live, one at a time, each re-checked as it is
  // written. A refusal now is a race with another writer: stop, and say
  // exactly what went live and what did not.
  let promoted: PagePublishEntry[] | undefined
  if (plans) {
    const committed = await commitPagePublishes(
      ctx.firestore,
      { ...pageInput, actor: { uid: 'api', email: null, ...apiActorFields(ctx) } },
      plans,
    )
    promoted = committed.promoted
    if (committed.ok === false && committed.status === 500) {
      return pagePublishFailure(ctx, committed)
    }
    if (committed.ok === false) {
      return pagePublishRefusal(ctx, committed, { promoted: committed.promoted, results: committed.pages })
    }
  }
  const promotedView = promoted ? { promoted } : {}

  // Pages went live, so a failure of the refresh after them still says which
  // did (AGL-4235): the refresh is what failed, not their publish.
  try {
    // The refresh below reads the routing map as the publishes left it.
    if (promoted) snap = await hostRef(ctx, hostId).get()
    // `screens` is the routing map the console route reads for the same purpose:
    // screen id → route path. A site with none is not an error — an unrouted or
    // empty site has no live page to drop — but it must not report a publish it
    // did not perform, which is the "reported fast, still slow" confusion the
    // original bug was made of.
    const screens = (snap.get('screens') ?? {}) as Record<string, unknown>
    const paths = [
      ...Object.values(screens)
        .filter((path) => typeof path === 'string')
        .map((path) => screenRoutePathToUrl(path as string)),
      // The pages plugins serve from the site's screens with no routing-map
      // entry of their own — a record template's (AGL-3475).
      ...(await pluginLivePaths({ hostId })),
    ].filter((path, index, all) => all.indexOf(path) === index)
    if (!paths.length) {
      return apiJson(
        {
          object: 'publish',
          site: hostId,
          published: false,
          reason: 'not_routed',
          pages: 0,
          ...promotedView,
        },
        { headers: ctx.headers },
      )
    }

    const result = await postTenantRevalidate({
      subdomain,
      hostId,
      paths,
      // Same second cache key as the console's own publish route — a site on a
      // custom domain serves its pages under `cname--{domain}`.
      cname: String(snap.get('cname') ?? '') || undefined,
    })
    return apiJson(
      {
        object: 'publish',
        site: hostId,
        published: result.reason === 'ok',
        // Named rather than swallowed: `not-configured` and a tenant refusal are
        // the two cases where a caller would otherwise read a success and keep
        // polling a page that never changed.
        reason: result.reason === 'ok' ? null : result.reason,
        pages: result.revalidated.length,
        // The tenant's own 250-path cap (AGL-1161). A site above it is refreshed
        // in part, and the remainder catches up when its hour-long ISR window
        // lapses — worth saying, because the caller is the one deciding whether
        // to poll.
        pagesDropped: result.pathsDropped,
        ...promotedView,
      },
      { headers: ctx.headers },
    )
  } catch (error) {
    if (!promoted) throw error
    console.error('api/v1 publish: refresh after the pages went live failed', error)
    return apiJson(
      {
        error: {
          type: 'internal_error',
          message: 'The pages in `promoted` went live, and refreshing the site’s live pages afterwards failed. Publish again without `pages` to refresh them.',
          code: 'refresh_failed',
        },
        promoted,
        results: promoted,
      },
      { status: 500, headers: ctx.headers },
    )
  }
}

/**
 * A list of pages an unexpected error stopped partway (AGL-4235): a 500 in
 * the error envelope, with what went live in `promoted` and every page's line
 * in `results`, the one that failed saying what was written for it. What was
 * thrown is logged, never sent.
 */
function pagePublishFailure(ctx: ApiV1Context, failed: PagePublishListFailure): Response {
  console.error('api/v1 publish: a page publish failed partway', failed.thrown)
  return apiJson(
    {
      error: { type: 'internal_error', message: failed.message, code: failed.code },
      promoted: failed.promoted,
      results: failed.pages,
    },
    { status: 500, headers: ctx.headers },
  )
}

/** The `type` each refusal status answers with, as `ApiErrors` names them. */
const PAGE_PUBLISH_ERROR_TYPES: Record<PagePublishListRefusal['status'], string> = {
  400: 'bad_request',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
}

/**
 * A refused page publish: the first refused page's status and reason in the
 * error envelope, and beside it every page's line (AGL-4235).
 */
function pagePublishRefusal(
  ctx: ApiV1Context,
  refused: PagePublishListRefusal,
  extra: { promoted?: PagePublishEntry[]; results: PagePublishEntry[] },
): Response {
  return apiJson(
    {
      error: { type: PAGE_PUBLISH_ERROR_TYPES[refused.status], message: refused.message, code: refused.code },
      ...extra,
    },
    { status: refused.status, headers: ctx.headers },
  )
}

/** A site's document, which every platform resource under a site hangs off. */
function hostRef(ctx: ApiV1Context, hostId: string) {
  return ctx.firestore.collection('hosts').doc(hostId)
}

// ── Media (read) ────────────────────────────────────────────────────────────

/**
 * Media is stored under BOTH scopes — `orgs/{orgId}/media` is the shared
 * organization library and `hosts/{hostId}/media` is one site's own files —
 * so the API publishes it at both `/v1/media` and `/v1/sites/{id}/media`
 * rather than picking one and lying about the other.
 *
 * `url` is the durable download URL and is always present. `cdnUrl` is the
 * CDN URL, which every asset that is not private has, so it is published as
 * a separate nullable field rather than folded into `url` — an integrator
 * building a public `<img>` needs to know which one it got. Private assets
 * carry neither a CDN path nor a usable public link and are marked
 * `private: true`.
 *
 * An asset uploaded before the CDN reached every plan (AGL-1152) has no
 * stored `cdnPath`; its stable path is derived from the library it lives in
 * and its id (AGL-3506). Publishing `null` for it pushed integrators onto
 * `url`, whose bytes reach the visitor straight from Storage — uncounted by
 * the bandwidth band and out of reach of a lockdown.
 */
function mediaView(
  doc: FirebaseFirestore.DocumentSnapshot,
  origin: string,
  cdnScope: string,
) {
  const data = doc.data() ?? {}
  const cdnPath = data.private
    ? undefined
    : ((data.cdnPath as string | undefined) ||
      `${MEDIA_CDN_ROUTE}/${cdnScope}/${doc.id}`)
  return {
    id: doc.id,
    object: 'media',
    fileName: data.fileName ?? null,
    contentType: data.contentType ?? null,
    sizeBytes: Number(data.sizeBytes ?? 0),
    width: typeof data.width === 'number' ? data.width : null,
    height: typeof data.height === 'number' ? data.height : null,
    alt: data.alt ?? null,
    description: data.description ?? null,
    tags: data.tags ?? [],
    folderId: data.folderId ?? null,
    url: data.url ?? null,
    cdnUrl: cdnPath ? `${origin}${cdnPath}` : null,
    private: Boolean(data.private),
    // The name → value fields set in the library's Details drawer (AGL-822).
    customMetadata: publishedCustomMetadata(data.customMetadata),
    // What the file carries inside itself — title, caption, keywords,
    // creator, location, camera (AGL-3339). `null` until the file has been
    // read, and never the details of bytes this asset no longer holds.
    embeddedMetadata: mediaEmbeddedPublicView(
      data.embeddedMetadata,
      data.contentSha256,
    ),
    created: serialize(data.createdAt) ?? null,
  }
}

/** Only string values: the map is typed, and a stray write must not leak. */
function publishedCustomMetadata(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
}

/**
 * Which media library a write lands in. Mirrors the fields of `MediaScope`
 * that a create actually needs — `resolveMediaScope` itself cannot be reused
 * here because it resolves a console USER's membership from a uid, and an API
 * key has none (the scope check and `orgOwnsHost` answer that question
 * instead).
 */
interface MediaWriteScope {
  collection: 'orgs' | 'hosts'
  /** Storage prefix: `orgs/{orgId}` or `hosts/{hostId}`. */
  base: string
  hostId: string | null
  /** `{hostId}` or `org:{orgId}` — the CDN route's scope segment. */
  cdnScope: string
}

/**
 * `POST /v1/media` and `POST /v1/sites/{siteId}/media` (AGL-2463).
 *
 * ## The wire format, and why it is not multipart
 *
 * A JSON body with base64 `data`, which is the SAME shape the console's own
 * direct upload route takes — not a new contract invented for the API. It
 * keeps `/v1` to one envelope, and it makes `Idempotency-Key` mean what
 * `conventions.md` publishes: one call, one create, retriable. The signed-URL
 * handshake was the alternative and is worse here on both counts — creation
 * becomes a two-call, three-party operation whose middle leg is not ours, so
 * an idempotency key has no coherent meaning across it.
 *
 * It is also the SAFER of the two, which decided it. The signed route hands
 * the client a URL and never sees the bytes, so it can only record the size
 * the caller declared and a digest derived from GCS's md5 (AGL-1629). Bytes
 * through this path are measured, sanitized and hashed by us:
 *
 * - **Content type**: `isAllowedUploadType`, the same allowlist the console
 *   uses. Refused with `415`.
 * - **Size**: `directUploadMaxBytes` for the type, measured on the DECODED
 *   bytes rather than on a declared `sizeBytes` a caller controls. `413`.
 * - **SVG**: `sanitizeSvgBuffer`, so a stored SVG cannot carry script.
 * - **Digest**: a full sha256 over the received bytes, which is what makes
 *   the takedown check below able to match. `451` when it does.
 * - **Quota**: `mediaStorageGate`, below.
 *
 * ## What this does NOT do, stated plainly
 *
 * There is **no malware or content scanning** at this chokepoint, because
 * there is none at any of the console's four either (AGL-1475) — this
 * endpoint inherits that gap rather than introducing it, and an operator
 * should not read the allowlist as though it were a scanner. There is also
 * **no magic-byte sniffing** anywhere in media ingress: the declared content
 * type is trusted, corrected only by file extension. So `isAllowedUploadType`
 * bounds what a file CLAIMS to be, not what it is, and a caller with a valid
 * key can store arbitrary bytes under an allowed type. The residual risk is
 * bounded by the same things that bound it for the console: uploads land in
 * the customer's own library, and serving is `Content-Type`-pinned. The docs
 * say this in the same words rather than repeating the "virus scanning" claim
 * that was there before and was never true.
 *
 * ## The money
 *
 * `mediaStorageGate`, through `resolveOrgMediaBand` and
 * `scopeBillsStorageOverage` — the SAME three helpers the console's ingress
 * routes call, never a second copy. Storage is already a charged dimension
 * (per-GB overage), so this consumes the existing meter and invents nothing.
 * A second implementation of the band is exactly the drift that keeps
 * `checkContactQuota` shared between capture and `POST /v1/contacts`.
 *
 * ## Ordering
 *
 * Deterministic refusals (415/413/400) sit ABOVE the idempotency claim, so a
 * broken payload never takes the key and the integrator can fix it and retry
 * with the same one. Everything conditional sits below and RELEASES the claim
 * on refusal — `createContact`'s rule, and the reason a create that exactly
 * fills the band stays retriable instead of replaying a `403` forever.
 */
async function createMedia(
  request: Request,
  ctx: ApiV1Context,
  scopeRef: FirebaseFirestore.DocumentReference,
  scope: MediaWriteScope,
  origin: string,
): Promise<Response> {
  const body = (await readJsonBody(request)) as Record<string, unknown>
  const fileName = String(body.fileName ?? 'upload').slice(0, 200)
  const declaredType = String(body.contentType ?? '')
  const contentType = normalizeUploadContentType(declaredType, fileName)

  if (!isAllowedUploadType(contentType)) {
    return ApiErrors.unsupportedMediaType({
      message: UPLOAD_TYPES_MESSAGE,
      code: 'unsupported_media_type',
      headers: ctx.headers,
    })
  }

  // Audio needs the integrator's rights confirmation (AGL-3716): a
  // `rightsConfirmed: true` field, the REST API's answer to the console's
  // checkbox. Refused above the idempotency claim like the other refusals
  // about the file itself.
  const rights = audioRightsVerdict({
    contentType,
    confirmed: body[AUDIO_RIGHTS_FIELD],
    purpose: body[MEDIA_UPLOAD_PURPOSE_FIELD],
    isPrivate: body['private'],
    uid: `api:${ctx.keyId}`,
  })
  if (rights.refusal) {
    return ApiErrors.badRequest({
      message: rights.refusal.message,
      code: rights.refusal.code,
      fields: { [AUDIO_RIGHTS_FIELD]: 'must be true for an audio file' },
      headers: ctx.headers,
    })
  }

  // Video ingress is behind a release flag (AGL-2830). Above the idempotency
  // claim with the other refusals about the file itself, so a key sent with a
  // refused video is still unused when the flag opens, and before the body is
  // decoded, so a refused video costs no inspection or digest.
  if (
    isVideoUploadType(contentType) &&
    !(await videoUploadsOpenForOrg(ctx.orgId))
  ) {
    return ApiErrors.forbidden({
      message: VIDEO_UPLOADS_PAUSED_MESSAGE,
      code: VIDEO_UPLOADS_PAUSED_CODE,
      headers: ctx.headers,
    })
  }

  // Strict base64. `Buffer.from(x, 'base64')` is famously permissive — it
  // silently drops anything it cannot decode — so a typo'd payload would
  // otherwise be stored as a short, corrupt file that reports success.
  const raw = String(body.data ?? '')
  const decoded = Buffer.from(raw, 'base64')
  if (!raw || !decoded.length || decoded.toString('base64').replace(/=+$/, '') !== raw.replace(/\s/g, '').replace(/=+$/, '')) {
    return ApiErrors.badRequest({
      message: '`data` must be the file\'s bytes, base64-encoded',
      code: 'validation_failed',
      fields: { data: 'not valid base64' },
      headers: ctx.headers,
    })
  }

  const maxBytes = Number(directUploadMaxBytes(contentType) ?? 0)
  if (!maxBytes || decoded.length > maxBytes) {
    return ApiErrors.payloadTooLarge({
      message: `File is too large (${Math.round(maxBytes / 1024 / 1024)}MB max for ${contentType})`,
      code: 'file_too_large',
      headers: ctx.headers,
    })
  }

  /**
   * STRUCTURAL inspection (AGL-1475). AGL-2463 shipped this route with the
   * gap written down — "no magic-byte sniffing anywhere in media ingress, the
   * declared type is trusted" — and this is that sentence being retired.
   *
   * It matters more here than on the console routes, not less. This is the
   * key-authenticated path: the caller is a migration tool or an agency's
   * automation, not a person watching a progress bar, and `media:write` was
   * added precisely so a key could fill a library unattended. A key that
   * leaks fills it unattended too.
   *
   * Structure only — not an antivirus scan. See `upload-inspection.ts` for
   * the exact boundary, and do not let it drift back into a scanning claim.
   */
  {
    const refusal = inspectUploadBytes({
      bytes: decoded,
      contentType,
      fileName,
    })
    if (refusal) {
      return ApiErrors.unsupportedMediaType({
        message: refusal.message,
        code: refusal.code,
        headers: ctx.headers,
      })
    }
  }

  // Sanitize BEFORE hashing and before measuring what we store, so the digest
  // and the counter both describe the bytes that actually landed.
  const svg = isSvgUploadType(contentType) ? sanitizeSvgBuffer(decoded) : null
  // And optimize an image's original BEFORE hashing, for the same reason: the
  // stored file is the optimized one (`optimizeMediaOriginal`), as on the
  // console's upload routes.
  const original = await optimizeMediaOriginal({
    buffer: svg ? svg.buffer : decoded,
    contentType,
    // `optimize` (AGL-4259): absent follows the workspace's "Compress images
    // on upload"; `false` is honoured only when the connection's person, or
    // the member who created the API key, holds "Upload images without
    // compression" — and ignored otherwise, never refused.
    enabled: await resolveUploadCompression({
      org: ctx.org,
      requested: body.optimize,
      mayUploadUncompressed: async () => {
        const person = ctx.uid ?? ctx.keyCreatedBy
        if (!person) return false
        const membership = await resolveOrgMembership(person, ctx.orgId)
        return memberHasOrgPermission(ctx.orgId, membership?.member, 'org.uploadUncompressedMedia')
      },
    }),
  })
  const buffer = original.buffer
  const contentSha256 = createHash('sha256').update(new Uint8Array(buffer)).digest('hex')
  const contentHash = contentSha256.slice(0, 16)

  const claimed = await claimWrite(
    ctx,
    scope.collection === 'hosts' ? (scope.hostId ?? '*') : '*',
    request.headers.get('Idempotency-Key'),
    'media',
  )
  if ('replay' in claimed) return claimed.replay
  const { claim } = claimed

  try {
    // The takedown ledger, matched on the digest we just computed — and on
    // the upload's own, when the stored file is the optimized one.
    const uploadedKeys = uploadedOriginalQuarantineKeys(original)
    const quarantine =
      (await getMediaQuarantine({ contentSha256, contentHash })) ??
      (uploadedKeys ? await getMediaQuarantine(uploadedKeys) : null)
    if (quarantine) {
      await claim.release()
      return ApiErrors.unavailableForLegalReasons({
        code: 'media_quarantined',
        headers: ctx.headers,
      })
    }

    // Video and document uploads are a paid capability; images are not.
    if (
      requiresFileUploadEntitlement(contentType) &&
      !checkEntitlement(ctx.org, 'videoMedia')
    ) {
      await claim.release()
      return ApiErrors.planRequired({
        message: 'Video and file uploads require a Pro plan',
        code: 'media_type_plan',
        headers: ctx.headers,
      })
    }

    const band = await resolveOrgMediaBand({
      firestore: ctx.firestore,
      orgId: ctx.orgId,
      org: ctx.org as never,
      currentHostId: scope.collection === 'hosts' ? scope.hostId : null,
    })
    const gate = mediaStorageGate({
      org: ctx.org as never,
      // Includes the incoming file, and keeps the caller's `Math.ceil(x) - 1`
      // convention (AGL-471) by handing the helper the same input the console
      // does rather than a second rounding rule.
      usedMb: (band.usedBytes + buffer.length) / (1024 * 1024),
      allowanceMb: band.allowanceMb,
      billsOverage: scopeBillsStorageOverage(scope.collection),
    })
    if (!gate.allowed) {
      await claim.release()
      return ApiErrors.planRequired({
        message: gate.error ?? `Storage limit reached (${gate.limitMb} MB)`,
        code: 'storage_quota',
        headers: ctx.headers,
      })
    }

    const mediaId = createResourceUid()
    const token = randomUUID()
    const folderId = body.folderId ? String(body.folderId).slice(0, 64) : null
    const folderPath = await folderStoragePath(scopeRef, folderId)
    // Built the same way the console's upload route builds it: the object
    // lives INSIDE its folder's Storage prefix, so the bucket tree mirrors the
    // library tree. (`mediaObjectPath` is the read-side helper — it derives a
    // path from an EXISTING media document, which a create does not have.)
    const objectPath =
      `${scope.base}/media/` + (folderPath ? `${folderPath}/` : '') + mediaId
    const bucket = firebaseAdmin
      .app()
      .storage()
      .bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET)
    await bucket.file(objectPath).save(buffer, {
      contentType,
      metadata: {
        cacheControl: 'public, max-age=31536000, immutable',
        metadata: { firebaseStorageDownloadTokens: token },
      },
    })
    const downloadUrl =
      `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/` +
      `${encodeURIComponent(objectPath)}?alt=media&token=${token}`

    const dimensions = isImageUploadType(contentType)
      ? (readImageDimensions(new Uint8Array(buffer)) ?? {})
      : {}
    const isPrivate = body.private === true
    const cdnAllowed = checkEntitlement(ctx.org, 'mediaCdn') && !isPrivate
    const variants = cdnAllowed
      ? await generateMediaVariants({
          buffer,
          contentType,
          sourceWidth: (dimensions as { width?: number }).width,
          objectPath,
          // The display copy too (AGL-3486), as the console's routes make it:
          // none for an original that is already the optimized file.
          display: mediaOriginalWantsDisplayCopy(original.optimizedFrom),
          saveVariant: async (path, bytes, type) => {
            await bucket.file(path).save(bytes, { contentType: type })
          },
        }).catch(() => null)
      : null
    // What the file carries inside itself (AGL-3339), read the way the
    // console's upload routes read it: time-boxed, and never a refusal.
    const embeddedMetadata = await embeddedMetadataAtIngress({
      contentType,
      bytes: new Uint8Array(buffer),
      contentSha256,
    })

    await scopeRef.collection('media').doc(mediaId).create({
      fileName,
      contentType,
      sizeBytes: buffer.length,
      url: downloadUrl,
      storagePath: objectPath,
      folderId,
      ...dimensions,
      ...(body.alt ? { alt: String(body.alt).slice(0, 500) } : {}),
      // What the console library filters and searches by (AGL-3327).
      ...mediaFilterKeys({
        fileName,
        contentType,
        alt: body.alt ? String(body.alt).slice(0, 500) : '',
        ...dimensions,
        // The details read at ingress join the search (AGL-3339).
        embeddedMetadata,
        contentSha256,
      }),
      contentHash,
      contentSha256,
      ...(original.optimizedFrom ? { optimizedFrom: original.optimizedFrom } : {}),
      ...(variants ? mediaVariantDocFields(variants) : { variants: [] }),
      ...(embeddedMetadata ? { embeddedMetadata } : {}),
      ...(svg?.removed?.length ? { svgSanitized: svg.removed } : {}),
      // The org library is shared across sites, so a file written there needs
      // a scope token or it matches no scoped read (AGL-1044).
      ...(scope.collection === 'orgs'
        ? { visibleTo: defaultScopeForNewResource({ hostId: null }) }
        : {}),
      // Stable, mediaId-keyed CDN URL (AGL-829). The helper applies the
      // plan-and-private rule itself, so this is the same expression the
      // console's three ingress routes write and cannot disagree with them.
      ...mediaCdnPathCreateField({
        billing: ctx.org as never,
        cdnScope: scope.cdnScope,
        mediaId,
        isPrivate,
      }),
      ...(isPrivate ? { private: true } : {}),
      // `sources.api`, beside the console's own uploads, so a merchant can see
      // which files an integration put there.
      uploadedBy: `api:${ctx.keyId}`,
      // Who confirmed an audio file's rights, and when (AGL-3716).
      ...rights.fields,
      createdAt: Timestamp.now(),
    })

    // The billed counter, LAST and by increment — the same write and the same
    // exclusion of generated variant bytes the console ingress routes make, so
    // ingress and `report-usage` keep describing one number.
    await scopeRef
      .collection('counters')
      .doc('media')
      .set(
        {
          bytes: firebaseAdmin.firestore.FieldValue.increment(buffer.length),
          count: firebaseAdmin.firestore.FieldValue.increment(1),
        },
        { merge: true },
      )
    // A video goes to the delivery provider after the response, like one
    // uploaded in the console (AGL-2824). Nothing runs without a provider.
    scheduleMediaDeliveryCopies({
      scope: {
        collection: scope.collection,
        scopeId: scopeRef.id,
        orgId: ctx.orgId,
        scopeRef,
      },
      mediaId,
      contentType,
    })

    const view = mediaView(
      await scopeRef.collection('media').doc(mediaId).get(),
      origin,
      scope.cdnScope,
    )
    // Stored as 200 so a replay is distinguishable from the fresh 201.
    await claim.record(200, view)
    return apiJson(view, { status: 201, headers: ctx.headers })
  } catch (error) {
    await claim.release()
    throw error
  }
}

async function handleScopedMedia(
  request: Request,
  ctx: ApiV1Context,
  url: URL,
  scopeRef: FirebaseFirestore.DocumentReference,
  scope: MediaWriteScope,
): Promise<Response> {
  const origin = url.origin
  const segmentsAll = url.pathname.split('/').filter(Boolean)

  // POST is a create on the COLLECTION only — never on `/media/{id}`, which
  // would read as a replace. Checked before the read scope so a write-only key
  // is not told it is missing `media:read` (AGL-900).
  if (request.method === 'POST') {
    if (segmentsAll[segmentsAll.length - 1] !== 'media') {
      return ApiErrors.methodNotAllowed({
        headers: { ...ctx.headers, Allow: 'GET' },
      })
    }
    const deniedWrite = requireScope(ctx, 'media:write')
    if (deniedWrite) return deniedWrite
    // A site's own library takes a connected app's file only where its
    // person may write the site's content (AGL-4235), off the document the
    // site router read. An API key is not asked: it has no person behind it.
    if (scope.collection === 'hosts') {
      const notPermitted = requireSitePermission(ctx, ctx.site?.snapshot, 'site.edit')
      if (notPermitted) return notPermitted
    }
    return createMedia(request, ctx, scopeRef, scope, origin)
  }

  const denied = requireScope(ctx, 'media:read')
  if (denied) return denied
  if (request.method !== 'GET') {
    return ApiErrors.methodNotAllowed({
      headers: { ...ctx.headers, Allow: 'GET, POST' },
    })
  }
  const collection = scopeRef.collection('media')
  // The trailing segment is the media id only on the `/media/{id}` shape.
  const mediaId =
    segmentsAll[segmentsAll.length - 2] === 'media'
      ? segmentsAll[segmentsAll.length - 1]
      : ''

  if (mediaId) {
    const snap = await collection.doc(mediaId).get()
    // `deletedAt` is the soft-delete marker every console read gates on.
    if (!snap.exists || snap.get('deletedAt')) {
      return ApiErrors.notFound({ message: 'No such file', headers: ctx.headers })
    }
    return apiJson(mediaView(snap, origin, scope.cdnScope), {
      headers: ctx.headers,
    })
  }

  let query: FirebaseFirestore.Query = collection
  const folder = url.searchParams.get('folder')
  if (folder) query = query.where('folderId', '==', folder)
  const { docs, nextCursor } = await paginate(query, url)
  const data = docs
    .filter((doc) => !doc.get('deletedAt'))
    .map((doc) => mediaView(doc, origin, scope.cdnScope))
  return listResponse(data, nextCursor, ctx.headers)
}

// ── Usage (read) ────────────────────────────────────────────────────────────

/**
 * `GET /v1/usage` (AGL-2277) — the caller's own meter, for the current
 * billing month.
 *
 * `/v1` is the metered surface: an integration is the thing generating
 * `apiRequestsPerMonth`, and until this shipped it had no way to ask how much
 * of the band it had spent. The only signal was the `429` at the end of the
 * month with a `Retry-After` pointing at the month boundary — a wall with no
 * approach — and no way at all to check whether a bulk import was about to
 * cross an audience or storage band.
 *
 * NO SCOPE, like `GET /v1/me`. An API key is an organization credential and
 * this is that organization's own meter; requiring, say, `datasets:read`
 * would mean a key scoped to contacts could not see the quota that refuses
 * it. It is metered as one request like everything else, which is why the
 * number it reports may be one behind — see the note on `apiRequests`.
 *
 * `apiRequests` is read from `orgs/{orgId}/apiUsage/{month}` — the LIVE
 * counter `refuseIfApiQuotaExhausted` enforces from, not the swept monthly
 * rollup, so what this reports and what refuses a request are the same
 * number. `dataStorageMb` is the opposite case by necessity: bytes are
 * measured by the `report-usage` sweep, so the honest field to publish is the
 * swept one that billing actually prices from, and its staleness is
 * documented rather than hidden behind a fresh but differently-derived
 * figure.
 */
export async function handleUsage(
  request: Request,
  ctx: ApiV1Context,
): Promise<Response> {
  if (request.method !== 'GET') {
    return ApiErrors.methodNotAllowed({
      headers: { ...ctx.headers, Allow: 'GET' },
    })
  }
  const orgRef = ctx.firestore.collection('orgs').doc(ctx.orgId)
  const month = apiUsageMonth()
  const [apiSnap, storageSnap, campaignEmailSnap, pluginFigures] =
    await Promise.all([
      orgRef.collection('apiUsage').doc(month).get(),
      orgRef.collection('usage').doc(month).get(),
      // The ORG counter, which is what `reserveCampaignEmailSends` claims
      // against. The per-site counter beside it is site history and answers a
      // different question; reporting it here would disagree with the gate.
      orgRef.collection('counters').doc('campaignEmailSends').get(),
      // What the plugins add (AGL-3080) — a band their records are metered
      // on (the data plugin's datasets, the CRM's records), the sizes of
      // their collections — each read by its plugin.
      ensurePluginDeclarations().then(() =>
        readApiV1UsageFigures(ctx, PLATFORM_USAGE_FIGURES),
      ),
    ])

  const apiQuota = checkApiRequestQuota(
    ctx.org as never,
    Number(apiSnap.get('count') ?? 0),
  )
  const storageQuota = checkDataStorageQuota(
    ctx.org as never,
    Number(storageSnap.get('dataStorageMb') ?? 0),
  )
  // A corrupt or negative counter must not read as headroom, the same clamp
  // `orgCampaignEmailSendsForMonth` applies on the server.
  const rawCampaignEmails = Number(campaignEmailSnap.get(month) ?? 0)
  const campaignEmailsUsed =
    Number.isFinite(rawCampaignEmails) && rawCampaignEmails > 0
      ? Math.floor(rawCampaignEmails)
      : 0
  const campaignEmailQuota = checkQuota(
    ctx.org as never,
    'emailSendsPerMonth',
    campaignEmailsUsed,
  )

  return apiJson(
    {
      object: 'usage',
      month,
      apiRequests: {
        ...usageBand(
          apiQuota.used,
          apiQuota.included,
          apiQuota.remaining,
          apiQuota.overageRateUsd,
        ),
        // The month's hard stop, overage included (AGL-4226): Starter's
        // ceiling, or `null` where there is none (Pro and up). Additive, so a
        // client reading the band's four fields is unaffected.
        ceiling: Number.isFinite(apiQuota.ceiling) ? apiQuota.ceiling : null,
        // What one counted unit is (AGL-4227): a request is one unit per
        // started 256 KB of the larger of its request and response body, so
        // `used` counts units, not calls.
        unitBytes: API_BILLING_UNIT_BYTES,
      },
      dataStorageMb: usageBand(
        storageQuota.usedMb,
        storageQuota.includedMb,
        storageQuota.remainingMb,
        storageQuota.overageRateUsd,
      ),
      /*
       * CAMPAIGN emails, not every email. `emailSendsPerMonth` governs
       * campaign volume alone — transactional mail is counted for cost and
       * never refused at any tier — so a band named `emails` would report a
       * limit the product does not enforce.
       *
       * `metered: false`, because this band is REFUSED rather than billed.
       * It is the one dimension here that hard-walls on a paid plan; the
       * others accept the excess and put it on the invoice. Passing a null
       * rate is how that difference reaches a caller rather than being
       * something they discover from a 403.
       */
      campaignEmails: usageBand(
        campaignEmailsUsed,
        campaignEmailQuota.limit,
        campaignEmailQuota.remaining,
        null,
      ),
      ...pluginFigures,
    },
    { headers: ctx.headers },
  )
}

/** The members of `GET /v1/usage` the platform answers, which no plugin may take. */
const PLATFORM_USAGE_FIGURES: ReadonlySet<string> = new Set([
  'object',
  'month',
  'apiRequests',
  'dataStorageMb',
  'campaignEmails',
])

// ── Dispatch ────────────────────────────────────────────────────────────────

/**
 * Runs the app's declarations step when no plugin has registered a `/v1`
 * resource — a process whose boot failed — so what the plugins serve,
 * describe and report is registered before it is read. The step memoizes
 * itself, so this is one attempt per process.
 */
async function ensurePluginDeclarations(): Promise<void> {
  if (apiV1Resources().length > 0 || apiV1SiteResources().length > 0) return
  await runPluginDeclarationsRepair().catch(() => false)
}

/** The top-level resources the plugins serve here, in registration order. */
export async function pluginApiV1ResourceNames(): Promise<string[]> {
  await ensurePluginDeclarations()
  return apiV1Resources().map(({ name }) => name)
}

/**
 * How the plugins describe the resources they serve, for the OpenAPI
 * document and the MCP tools derived from it.
 */
export async function describePluginApiV1Resources(): Promise<ApiV1ResourceDescription[]> {
  await ensurePluginDeclarations()
  return describeApiV1Resources()
}

/**
 * The resource a plugin serves under `/v1/<name>` (AGL-3080), or `null`.
 *
 * Registered at the console's boot from the plugin's console server
 * declarations; a name no registration answers is asked once more after
 * running the app's declarations step, so a process whose boot failed
 * repairs itself rather than answering `404` for a resource it serves.
 */
async function pluginResource(name: string) {
  const found = apiV1Resource(name)
  if (found) return found
  if (!(await runPluginDeclarationsRepair().catch(() => false))) return null
  return apiV1Resource(name)
}

/** The resource a plugin serves under a site, on the same repair-once terms. */
async function pluginSiteResource(name: string) {
  const found = apiV1SiteResource(name)
  if (found) return found
  if (!(await runPluginDeclarationsRepair().catch(() => false))) return null
  return apiV1SiteResource(name)
}

/**
 * Hand a request to the plugin that serves it, after the plan question.
 *
 * The plan comes before the scope and before the handler, here rather than
 * inside each: a scope is mintable on a key whose org was later moved to a
 * plan without the feature by a staff override, and a scope that still
 * answered would be the shell's "extensions cannot bypass entitlements"
 * promise broken over the wire. Same shape as the `dataStore` refusal on
 * datasets. A registration that names no feature asks its own plan
 * questions, in the order it documents.
 */
function servePluginResource(
  resource: ApiV1Resource,
  request: Request,
  ctx: ApiV1Context,
  segments: string[],
  url: URL,
): Promise<Response> {
  const { entitlement } = resource
  if (entitlement && !checkEntitlement(ctx.org, entitlement.feature)) {
    return Promise.resolve(
      ApiErrors.planRequired({
        message: entitlement.message,
        code: entitlement.feature,
        headers: ctx.headers,
      }),
    )
  }
  return resource.handle(request, ctx, segments, url)
}

/** Route a `/v1/<resource>/...` request to its handler. */
export async function dispatchResource(
  request: Request,
  ctx: ApiV1Context,
  segments: string[],
): Promise<Response> {
  const url = new URL(request.url)
  switch (segments[0]) {
    case 'sites':
      return handleSites(request, ctx, segments, url)
    case 'media':
      // The ORGANIZATION library. A site's own files are the same resource
      // under `/v1/sites/{siteId}/media`.
      return handleScopedMedia(
        request,
        ctx,
        url,
        ctx.firestore.collection('orgs').doc(ctx.orgId),
        {
          collection: 'orgs',
          base: `orgs/${ctx.orgId}`,
          hostId: null,
          cdnScope: `org:${ctx.orgId}`,
        },
      )
  }
  /*
   * A resource a plugin models is the plugin's (AGL-3080): it registered a
   * handler under the name, and the plan feature the resource needs, which
   * `servePluginResource` asks first.
   */
  const plugin = segments[0] ? await pluginResource(segments[0]) : null
  if (plugin) return servePluginResource(plugin.resource, request, ctx, segments, url)
  return ApiErrors.notFound({
    message: `Unknown endpoint: /v1/${segments.join('/')}`,
    headers: ctx.headers,
  })
}
