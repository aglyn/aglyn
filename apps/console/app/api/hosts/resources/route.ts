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

// The leaf module, not the server barrel: specs stage that barrel as a
// closed world, and the list keys every create stamps (AGL-3321) are
// nothing they have reason to name.
import { contentEditStamp } from '@aglyn/aglyn/app-utils/content-write-stamp'
import { holdsSiteKey, siteKeyRefusal } from '@aglyn/aglyn/app-utils/host-permissions'
import { artifactCreateListKeys } from '@aglyn/aglyn/app-utils/artifact-list-keys'
import { pluginRequestFromWeb } from '@aglyn/aglyn/server'
import {
  AUTHORS_MAX_PER_HOST,
  checkEntitlement,
  checkHostRegisterQuota,
  checkQuota,
  createResourceUid,
  encodeStoredNodes,
  ENTRIES_MAX_PER_COLLECTION,
  newFormListFields,
  NON_PAGE_SCREEN_MAX_PER_HOST,
  type OrgEntitlements,
  type OrgFeatureFlags,
  SCREEN_KIND_EMAIL,
  SCREEN_KIND_GROUP,
  screenClaimsToBeAPage,
} from '@aglyn/aglyn/server'
import {
  duplicateResource,
  emailUnverifiedResponse,
  firebaseAdmin,
  getLockdownVerdict,
  getOrgForHost,
  type HostActivityTarget,
  isImpersonationSession,
  lockdownJsonResponse,
  logHostActivity,
} from '@aglyn/tenant-data-admin'
import { isDuplicableHostResourceKind } from '@aglyn/aglyn/app-utils/duplicate-resource'
import {
  countLiveDocuments,
  deletedTemplatesCounted,
  liveDocumentCount,
  TOMBSTONE_FIELD,
} from '@aglyn/aglyn/app-utils/live-document-count'
import {
  hostResourcePlatformCap,
  pluginHostResource,
} from '@aglyn/aglyn/plugin-manager/plugin-host-resources'
import { isReusableComponentKind } from '@aglyn/aglyn/app-utils/reusable-component-kind'
import { withMatchableConditions } from '@aglyn/aglyn/app-utils/reusable-prop-values'
import {
  contentAuthorQueryFields,
  entryTitleSearchFields,
} from '@aglyn/aglyn/app-utils/content-query-fields'
import { Timestamp } from 'firebase-admin/firestore'
import {
  billableScreenIds,
  nonPageScreenIds,
  readScreenSources,
} from './count-billable-screens'
import { announceLivePaths } from '../../../../utils/server/announce-live-paths'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import { isSitePath } from '../../_lib/external-destination'

/**
 * The one plan quota billed as a per-site ALLOCATION of an org pool rather
 * than an org-level number (AGL-1775): register seats. Whichever kind declares
 * it is counted against the site's allocation.
 */
const HOST_ALLOCATED_QUOTA_KEY = 'posRegisters'

/** One kind this route creates: core's own, or one a plugin declared. */
interface HostResource {
  collection: string
  /**
   * The host subcollection whose DOCUMENT owns `collection`, for a resource
   * that does not sit directly under the host (AGL-2266).
   *
   * Only `entry` needs it — `hosts/{h}/collections/{cid}/entries/{eid}` — and
   * the parent id arrives as `body.parentId`. Declared rather than special-
   * cased at the one call site because the cap, the count and the create all
   * have to address the same reference: a nested resource whose cap counted
   * the wrong collection would be a cap that never says no.
   */
  parentCollection?: string
  /** Numeric per-plan cap; omit for entitlement-only (boolean) features. */
  quotaKey?: keyof OrgEntitlements & string
  /**
   * Flat platform cap that does NOT vary by plan, so it has no
   * `OrgEntitlements` key to look up (AGL-1360). Enforced the same way a
   * quota is — counted from a server read — because the alternative is
   * trusting a number the client computed.
   */
  maxPerHost?: number
  /**
   * Set when the collection soft-deletes (delete stamps `deletedAt` rather
   * than removing the doc). The cap must then count LIVE docs only, or
   * deleting never frees a slot — the AGL-1173 screens bug, one cap over.
   */
  softDeletes?: boolean
  entitlement?: keyof OrgFeatureFlags
  /**
   * Require the PUBLISH role rather than the write role (AGL-1881).
   *
   * The default below is `hostRoleCanWrite`, which admits `author`, and for
   * almost every resource that is correct: creating a screen, layout or
   * component is authoring, and nothing it creates is reachable until a
   * publish act registers it. A kind with no such second step — one that
   * decides what the live site serves the moment it exists — asks the narrower
   * question, and asks it on the same axis the rules do.
   */
  requiresPublishRole?: boolean
  /** Human label for quota error messages. */
  label: string
  /**
   * How a create of this resource appears in the site activity log.
   *
   * Declared per resource rather than derived from `label`, which is
   * PLURAL for quota copy ("this site can run 5 screens") and reads wrong
   * as an audit line. `type` is the `HostActivityTarget` union, so a row
   * filters and deep-links exactly like one the console used to write;
   * `content` is the honest fallback for the resources that union has no
   * member for, rather than inventing one per collection.
   */
  activity: { type: HostActivityTarget['type']; noun: string }
  /**
   * Keys the client may set. Anything else in `data` is dropped rather
   * than stored — including the fields the UI later presents as
   * trustworthy (provenance, counts, review verdicts), which the client
   * must never be the one writing. Derived from what the console's
   * creation paths actually send, not guessed: a list narrower than its
   * callers loses authoring input silently, which is the worse failure.
   */
  fields: ReadonlyArray<string>
  /** Constant values every create writes, never from the client (a declared kind's). */
  stamps?: Readonly<Record<string, unknown>>
  /** The destination that takes the approver's uid when it leaves the site (a declared kind's). */
  externalDestination?: { field: string; approvedByField: string }
  /** The field whose site path is live the moment the document exists (a declared kind's). */
  livePathField?: string
}

/**
 * The platform's own quota-governed host subcollections (AGL-473): each entry
 * maps a create action to its collection, per-plan quota key, and (when the
 * feature itself is paid) the entitlement flag. Firestore rules deny
 * client-side `create` on these collections, so this route is the only
 * creation path — updates and deletes stay client-direct (they don't consume
 * quota).
 *
 * A plugin's kinds are not here. The plugin that owns a collection declares
 * the kind it is created as in `plugins.config.json`, compiled into
 * `plugin-host-resources` ({@link resourceFor}), so this route names no
 * plugin's model and a kind nobody declares is refused as unknown (AGL-3080).
 *
 * Every entry carries `fields`: the keys the client may set, and nothing
 * else is stored (AGL-1377). This was a deny-list — everything persisted
 * unless a `serverManagedFields` entry named it — which is the bet this
 * repo lost three times in one night: AGL-1354 (four entitlement-bearing
 * org fields client-writable because the rules deny-list never learned
 * them), AGL-1364 (two more, each the sibling of a field somebody DID
 * remember), and AGL-1355/AGL-1361 filed to stop the recurrence. A
 * deny-list is only correct while somebody keeps it current; an
 * allow-list makes the next field fail until it is classified, which is
 * the property the sibling route /api/hosts/collections already has.
 *
 * `createdAt`/`updatedAt` appear in no list: they are stamped below on
 * every create, so a client clock is never a fact about the document.
 * Nor does any list carry `deletedAt` — soft-delete state is what the
 * caps count, and a client that could create an already-deleted doc
 * could create any number of them.
 */
const RESOURCES: Record<string, HostResource> = {
  // Sent by the screens page (displayName/description/slug, or a page group's
  // `kind: 'group'`), the template installers (adds `seo`) and the email
  // composer (`kind: 'email'`).
  // `versionId` points at the first version the caller is about to mint.
  screen: {
    collection: 'screens',
    quotaKey: 'screensPerHost',
    label: 'pages',
    activity: { type: 'screen', noun: 'screen' },
    fields: ['displayName', 'description', 'slug', 'seo', 'kind', 'versionId'],
  },
  // Templates (AGL-666) are inert until instantiated, so they carry no
  // entitlement of their own — the gate is on what you make FROM them
  // (screensPerHost, sharedLayoutsPerHost, reusableComponents). `source`
  // is stamped below and absent here, so a client cannot claim
  // marketplace provenance by sending it.
  template: {
    collection: 'templates',
    quotaKey: 'templatesPerHost',
    // A deleted template frees its slot (AGL-3918); the count below keeps
    // its own starter exclusion and subtracts the deleted ones from it.
    softDeletes: true,
    label: 'templates',
    activity: { type: 'template', noun: 'template' },
    fields: [
      'kind',
      'displayName',
      'description',
      'placeholders',
      'nodes',
      'rootId',
      // A component or layout template's declared properties (AGL-2932).
      'props',
      'slug',
      'seo',
      // A component template's own kind — pages or emails (AGL-3287) —
      // checked below like the component's.
      'componentKind',
    ],
  },
  // `versions` used to sit here: an array the layouts page seeded alongside
  // `versionId` while every reader used the `versions` SUBCOLLECTION, and
  // nothing kept it in step as versions were added, so it was stale from the
  // second version onward. Removed at the caller first and then here
  // (AGL-1384) — the other order is the silent narrowing AGL-1377 warns
  // about, and it would have dropped the field while a live caller still
  // sent it.
  layout: {
    collection: 'layouts',
    quotaKey: 'sharedLayoutsPerHost',
    // Deleting a layout stamps `deletedAt` and keeps the document, so the
    // allowance counts live ones (AGL-3918), as the layouts page reads it.
    softDeletes: true,
    label: 'shared layouts',
    activity: { type: 'layout', noun: 'shared layout' },
    fields: ['displayName', 'description', 'versionId'],
  },
  // Counted against `componentsPerHost` alone since AGL-3615: Free 1, every
  // paid plan unlimited. It was entitlement-only (`reusableComponents`, a
  // Starter+ boolean), and the create is still server-enforced because a
  // component renders on the live site (AGL-473). It is no longer behind the
  // flag, the way a saved form left it (AGL-3597): a Free site saves its one
  // component and is refused the second for capacity, with the upgrade
  // path. Refused at the create only, so a site already holding more keeps
  // every component; nothing is counted on a plan whose allowance is
  // unlimited beyond the one aggregation the count costs.
  //
  // `hostId` used to sit here: it duplicated the document's own path,
  // hosts/{hostId}/components/{id}, nothing read it, and the other two
  // component creators never sent it — so the collection was already
  // inconsistent about carrying it. Removed at the components page first and
  // then here (AGL-1384).
  reusableComponent: {
    collection: 'components',
    quotaKey: 'componentsPerHost',
    // Deleting a component stamps `deletedAt` and keeps the document, so the
    // allowance counts LIVE ones: a Free site that deletes its one component
    // may make another (the AGL-1173 screens bug, one collection over).
    softDeletes: true,
    label: 'reusable components',
    activity: { type: 'component', noun: 'reusable component' },
    // `props` is sent by Use template, whose tree binds to the properties it
    // carries (AGL-2932); a component made in the besigner declares them by
    // update instead. `kind` is sent for a reusable email block (AGL-3287) by
    // every creator that can make one, and is checked below.
    fields: ['displayName', 'description', 'rootId', 'nodes', 'props', 'kind'],
  },
  /*
   * The form entity (`docs/specs/reusable-forms.md` §2b):
   * `hosts/{hostId}/forms/{formId}`, the thing a submission's `formId` points
   * at. Before it, a form's whole identity was the caption an author typed —
   * so renaming one split its submission history, and two pages sharing a
   * label had always been one list.
   *
   * ONE gate: `formsPerHost`, how many saved forms one site may hold — Free
   * 1, Starter 5, Pro and Custom unlimited (AGL-4158). It is deliberately NOT behind `reusableComponents`: a Free
   * site saves its one form, as it saves its one component (AGL-3615). It
   * rides an entitlement key so the refusal happens inside the counting
   * transaction, and so one org's number can be overridden by contract.
   *
   * The count is checked at the create and nowhere else, so a site holding
   * more forms than its plan now allows keeps every one of them; only the
   * next create is refused, with the over-limit copy and the upgrade path.
   *
   * The catalog is the only thing this counts. A `Form` node drawn on a page
   * and left unbound has no document here, so a site whose allowance is spent
   * still collects submissions; those are rationed by
   * `formSubmissionsPerMonth`, on their own axis, at their own numbers.
   *
   * ⚠️ No `softDeletes`. That branch reads EVERY document to count live ones,
   * and a form is deleted outright — its submissions are not, and they keep
   * their `formId`, so the per-form list of a deleted form is still readable
   * and nothing a visitor sent is lost with the definition.
   */
  form: {
    collection: 'forms',
    quotaKey: 'formsPerHost',
    label: 'forms',
    activity: { type: 'content', noun: 'form' },
    // `rootId` and `nodes` are the DESIGN, seeded at create the way a
    // reusable component's are, so a form opens in the besigner with a canvas
    // instead of needing one grafted on later. `fields` is what the form
    // DECLARES and stays separate: the design is what an author draws, the
    // declaration is what the submission path reads, and publishing is the
    // moment `checkFormContract` requires the two to agree.
    fields: [
      'displayName',
      'slug',
      'fields',
      'consentFieldName',
      'optInOnSubmit',
      'routing',
      'legacyMatch',
      'rootId',
      'nodes',
    ],
  },
  /**
   * Content-collection entries (AGL-2266) — the ONE resource here that does
   * not live directly under the host, hence `parentCollection`.
   *
   * Entries were the other client-direct writable class: a dedicated rules
   * block re-grants create/update/delete to any editor, on purpose, because
   * the catch-all's name-based exclusions must not reach them. That left the
   * only quota-governed content shape with no quota. CREATE moves here; update
   * and delete stay client-direct exactly as they are for every other resource
   * in this table, because neither consumes a slot.
   *
   * `fields` is the entry editor's whole payload minus the three publish keys.
   * `status`, `publishedAt` and `publishAt` are absent deliberately: the rules
   * admit an author's create only when it is a draft, and a create that
   * arrived already published would be a publish wearing a create's clothes —
   * the same sentence the entries rule block makes. `status: 'draft'` is
   * stamped below instead, so the server decides it rather than the client.
   */
  entry: {
    collection: 'entries',
    parentCollection: 'collections',
    maxPerHost: ENTRIES_MAX_PER_COLLECTION,
    label: 'entries',
    activity: { type: 'content', noun: 'entry' },
    fields: [
      'title',
      'slug',
      'excerpt',
      'body',
      'coverImage',
      'coverImageAlt',
      // The featured video (AGL-2954), which the editor writes beside the
      // cover.
      'coverVideo',
      // Its length in seconds (AGL-3584), written beside it.
      'coverVideoDuration',
      'seoTitle',
      'seoDescription',
      'authorName',
      'categoryId',
      'category',
      'tags',
      // The custom-author reference (AGL-2486). An allow-list narrower than
      // its caller loses authoring input silently, which is the failure this
      // table's own comment calls the worse one.
      'authorId',
    ],
  },
  /**
   * Custom content authors (AGL-2486): `hosts/{hostId}/authors/{authorId}`,
   * the byline a post is published under.
   *
   * Server-created for the AGL-2266 reason and no other — a new host
   * subcollection the client could create is unbounded Firestore documents
   * mintable from the browser against a $0 subscription. `AUTHORS_MAX_PER_HOST`
   * is a flat platform cap, not a plan dimension: no `OrgEntitlements` key,
   * every plan gets the same number, nothing here is priced.
   *
   * Update and delete stay client-direct, exactly like `action`: neither
   * creates a document, so neither can raise the count the cap is about, and
   * the authors tab edits a record in place.
   */
  author: {
    collection: 'authors',
    maxPerHost: AUTHORS_MAX_PER_HOST,
    label: 'authors',
    activity: { type: 'content', noun: 'author' },
    fields: [
      'type',
      'name',
      // The author's page address (AGL-2518). Same reasoning as `links`
      // below: dropped on creation and kept on every edit after is the kind
      // of half-working that reads as a flaky save.
      'slug',
      'url',
      'image',
      'jobTitle',
      'worksFor',
      'sameAs',
      // The rendered profile rows (AGL-2516). Creation goes through this
      // allowlist while updates are client-direct, so omitting it here would
      // drop the links off a NEW author and keep them on every edit after —
      // the kind of half-working that reads as a flaky save.
      'links',
      'bio',
      // How the author's own PAGE describes and pictures itself: the search
      // snippet that overrides the bio, and the share card that overrides the
      // portrait. Same reasoning as `links` above — an author created with
      // both filled in must not arrive with neither.
      'seoDescription',
      'seoImage',
      'seoImageAlt',
    ],
  },
}

/**
 * The kind a `resource` names, or `null` for one nobody declares — which the
 * handler refuses as unknown. Never an open field list.
 *
 * Core's own table first, by OWN property only: a key like `constructor`
 * reads the object prototype on a plain lookup. Then the kinds plugins
 * declared, compiled from `plugins.config.json` so the answer does not depend
 * on this process having loaded any plugin (AGL-3080). A declaration's flat
 * cap is resolved by name from core's constants; a name core does not hold is
 * `misdeclared`, and the create is refused rather than left uncapped.
 */
function resourceFor(key: string): HostResource | 'misdeclared' | null {
  if (Object.prototype.hasOwnProperty.call(RESOURCES, key)) return RESOURCES[key]
  const declared = pluginHostResource(key)
  if (!declared) return null
  const maxPerHost = declared.platformCap
    ? hostResourcePlatformCap(declared.platformCap)
    : undefined
  if (maxPerHost === null) return 'misdeclared'
  return {
    collection: declared.collection,
    ...(declared.quotaKey
      ? { quotaKey: declared.quotaKey as keyof OrgEntitlements & string }
      : {}),
    ...(maxPerHost != null ? { maxPerHost } : {}),
    ...(declared.softDeletes ? { softDeletes: true } : {}),
    ...(declared.entitlement
      ? { entitlement: declared.entitlement as keyof OrgFeatureFlags }
      : {}),
    ...(declared.requiresPublishRole ? { requiresPublishRole: true } : {}),
    label: declared.label,
    activity: {
      type: (declared.activityType ?? 'content') as HostActivityTarget['type'],
      noun: declared.activityNoun,
    },
    fields: declared.fields,
    ...(declared.stamps ? { stamps: declared.stamps } : {}),
    ...(declared.externalDestination
      ? { externalDestination: declared.externalDestination }
      : {}),
    ...(declared.livePathField ? { livePathField: declared.livePathField } : {}),
  }
}

/** Payload cap: none of these docs legitimately approach this size. */
const MAX_DATA_BYTES = 256 * 1024

/**
 * Generic quota-enforced creation for host resources (AGL-473). Body:
 * `{ hostId, resource, data, id?, count? }` — the permitted keys of `data`
 * are written as the doc (AGL-1377), with createdAt/updatedAt stamped
 * server-side, `id` lets the console pre-generate ids it needs to
 * reference immediately, and
 * batch creates pass `records: [data...]` via `resource` importers later.
 * Role model mirrors the rules' canWriteHostContent: host member role
 * admin/editor, owning org not suspended. Quotas/entitlements ride the
 * owning org's doc (AGL-238); a plan-less org resolves as `free`.
 */
/** Whether the document at `ref` was made by `uid`; false when it cannot be read. */
async function madeBy(
  ref: FirebaseFirestore.DocumentReference | undefined,
  uid: string | undefined,
): Promise<boolean> {
  if (!ref || !uid) return false
  try {
    const stored = await ref.get()
    return stored.exists && stored.get('createdBy') === uid
  } catch {
    return false
  }
}

async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })

  const hostId = String(body?.hostId ?? '')
  const resourceKey = String(body?.resource ?? '')
  /**
   * `action: 'duplicate'` (AGL-2936): the same door, copying a document the
   * site already holds instead of creating one from a payload. The kind
   * vocabulary is the duplicate catalog's — `component` rather than this
   * table's `reusableComponent`, plus `emailDesign` for a `kind: 'email'`
   * screen — because that catalog is what the row menus, the docs and the
   * AI tool share. Nothing else in the body is read: the copy is made from
   * the stored source, never from anything the client sends about it.
   */
  const duplicating = String(body?.action ?? '') === 'duplicate'
  const found = duplicating ? undefined : resourceFor(resourceKey)
  if (found === 'misdeclared') {
    console.error(`hosts/resources: "${resourceKey}" names a platform cap core does not hold`)
    return Response.json({ error: 'That resource cannot be created' }, { status: 500 })
  }
  const resource = found ?? undefined
  if (!hostId || (!duplicating && !resource)) {
    return Response.json({ error: 'Missing hostId or unknown resource' }, { status: 400 })
  }
  if (duplicating && !isDuplicableHostResourceKind(resourceKey)) {
    return Response.json({ error: 'That resource cannot be duplicated' }, { status: 400 })
  }
  const data = duplicating ? {} : body?.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return Response.json({ error: 'Missing data' }, { status: 400 })
  }
  if (JSON.stringify(data).length > MAX_DATA_BYTES) {
    return Response.json({ error: 'Payload too large' }, { status: 413 })
  }

  // The document a create aims at and who sends it, for the ALREADY_EXISTS answer below (AGL-4061).
  let createdTarget: FirebaseFirestore.DocumentReference | undefined
  let createdBy: string | undefined
  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const hostSnapshot = await hostRef.get()
    if (!hostSnapshot.exists) {
      return Response.json({ error: 'Unknown site' }, { status: 404 })
    }
    // `author` (AGL-2334): creating a screen, layout or component is
    // AUTHORING — the document is not reachable by anyone until a route is
    // registered for it, and registering a route is refused in the rules.
    //
    // Except where the resource says otherwise (AGL-1881). Both predicates
    // take `unknown` and answer by set membership, so an absent `memberRoles`
    // entry arrives as `undefined`, is in neither set, and fails CLOSED —
    // which matters here because `strictNullChecks` is off and the missing
    // role would otherwise just be falsy in whichever direction the
    // expression happened to lean.
    // The keys whose presets are those two sets (AGL-4047): "Publish site
    // content" for a resource that is live once it exists, else "Edit site
    // content", each read as the rules read it.
    const roleKey = resource?.requiresPublishRole ? 'site.publish' : 'site.edit'
    if (!holdsSiteKey(hostSnapshot, decoded.uid, roleKey)) {
      return Response.json({ error: siteKeyRefusal(roleKey) }, { status: 403 })
    }

    // Quota/entitlements ride the owning org's doc (AGL-238); suspension
    // mirrors the rules' hostOrgSuspended (fail-open for pre-org hosts).
    // Lockdown verdict (AGL-1501): subsumes the old bare `suspendedAt` check
    // — same org read, plus platform/host/user scopes and the distinct 423
    // body. Staff bypass is the un-panic invariant.
    const ownerOrg = await getOrgForHost(hostId)
    const org = (ownerOrg?.org ?? {}) as any
    //
    // Audited for read-only (AGL-1625) and left deriving from the method.
    // `resource` selects a COLLECTION, not an operation: every value in
    // RESOURCES lands on the same `create()` below, and the counting reads
    // in between exist only to gate that create. POST → `write` is exact.
    const lockdown = await getLockdownVerdict({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org,
      host: hostSnapshot.data(),
    })
    if (lockdown) return lockdownJsonResponse(lockdown)
    // The copy itself: the shared module meets the band, makes the name and
    // slug unique, carries the version, writes the activity rows and honors
    // the attempt key. This route's part is the door — who is asking, and
    // whether they may write this site — which it has just settled.
    if (duplicating && isDuplicableHostResourceKind(resourceKey)) {
      const result = await duplicateResource(resourceKey, {
        orgId: ownerOrg?.orgId ?? String(hostSnapshot.get('orgId') ?? ''),
        hostId,
        sourceId: String(body?.sourceId ?? ''),
        name: typeof body?.name === 'string' ? body.name : null,
        uid: decoded.uid,
        email: decoded.email ? String(decoded.email) : null,
        org,
        attemptKey: typeof body?.attemptKey === 'string' ? body.attemptKey : null,
      })
      if (result.ok === false) {
        return Response.json({ error: result.error }, { status: result.status })
      }
      return Response.json(result, { status: 200 })
    }
    if (!resource) {
      return Response.json({ error: 'Unknown resource' }, { status: 400 })
    }
    if (resource.entitlement && !checkEntitlement(org, resource.entitlement)) {
      return Response.json({
        error: `This feature is not included in your plan — see Billing`,
      }, { status: 403 })
    }

    // `kind` is on the screen allow-list because the email composer must send
    // `kind: 'email'` on the create it owns. Since AGL-1400 that list carries a
    // second value the count subtracts on, and a client able to send it would
    // mint a screen the cap never saw — the exact create-time hole AGL-1383
    // described, one field over. A template is made by demoting a page
    // (/api/hosts/screens), which is free precisely because the page was paid
    // for; promoting it back meets this same gate.
    //
    // Keyed off the PREDICATE and not off `=== SCREEN_KIND_TEMPLATE` (AGL-2092).
    // The enumeration was correct for exactly as long as there were two
    // billing-excluding values, and `kind: 'error'` made it wrong the day it
    // landed: a create carrying it would have minted an unbilled screen here,
    // outside the four-slot bound that is the whole reason the assignment route
    // owns the stamp. Written as "not a page, and not the one exception", a
    // future non-page kind is refused by default — which is the same shape the
    // flat cap thirty lines below already uses, and for the same stated reason.
    //
    // A page GROUP (AGL-3463) is the second value born rather than converted
    // to. It has no promotion to gate: no route converts a group into
    // anything, the rules freeze `kind`, and the serve path refuses it, so a
    // group can never become the page a create here would have charged for.
    const requestedKind = (data as Record<string, unknown>)['kind']
    const createsGroup =
      resourceKey === 'screen' && requestedKind === SCREEN_KIND_GROUP
    if (
      resourceKey === 'screen' &&
      typeof requestedKind === 'string' &&
      requestedKind !== SCREEN_KIND_EMAIL &&
      !createsGroup &&
      !screenClaimsToBeAPage({ kind: requestedKind })
    ) {
      return Response.json({
        error:
          `Create the page, then convert it — a page cannot be created ` +
          `as '${requestedKind}'`,
      }, { status: 403 })
    }

    /*
     * WHERE A COMPONENT IS PLACED (AGL-3287): on pages, or in emails.
     *
     * Refused rather than dropped, unlike an unknown KEY below. A value the
     * drawers do not know files the component under neither of them, so
     * storing it makes a component nobody can place — and dropping it would
     * quietly turn an email block into a page component, which is the one
     * outcome the field exists to prevent. A template carries the same value
     * for the component it makes.
     */
    const componentKindField =
      resourceKey === 'reusableComponent'
        ? 'kind'
        : resourceKey === 'template'
          ? 'componentKind'
          : null
    const requestedComponentKind = componentKindField
      ? (data as Record<string, unknown>)[componentKindField]
      : undefined
    if (
      requestedComponentKind !== undefined &&
      !isReusableComponentKind(requestedComponentKind)
    ) {
      return Response.json(
        {
          error:
            'A component is placed on pages or in emails — ' +
            `'${String(requestedComponentKind)}' is neither`,
        },
        { status: 400 },
      )
    }

    /**
     * The collection the create is addressed to (AGL-2266).
     *
     * For everything but `entry` that is a host subcollection. An entry hangs
     * off a content-collection DOCUMENT, so the parent id is required and
     * checked to exist: a create under a missing parent would land an orphan
     * in a collection nothing lists, and — because the cap counts the parent's
     * entries — every such orphan would be counted against a different, empty
     * collection. An unbounded store reached through a bounded route is the
     * failure this whole issue is about, so the parent is verified rather than
     * assumed.
     */
    let collectionRef = hostRef.collection(resource.collection)
    if (resource.parentCollection) {
      const parentId = String(body?.parentId ?? '').slice(0, 64)
      if (!parentId) {
        return Response.json({ error: 'Missing parentId' }, { status: 400 })
      }
      const parentRef = hostRef
        .collection(resource.parentCollection)
        .doc(parentId)
      if (!(await parentRef.get()).exists) {
        return Response.json(
          { error: `Unknown ${resource.parentCollection} document` },
          { status: 404 },
        )
      }
      collectionRef = parentRef.collection(resource.collection)
    }
    // The routing map decides which screens count (AGL-1383), and the host
    // snapshot above already holds it — no second read.
    const routingMap = hostSnapshot.get('screens')
    const id = typeof body?.id === 'string' && body.id
      ? String(body.id).slice(0, 64)
      : createResourceUid()
    // Allow-list, not deny-list (AGL-1377): a key nobody classified is not
    // stored, so the next field added to a model is inert here until it is
    // named — rather than persisted by default and noticed later.
    //
    // Dropped, not rejected: a client sending an unknown key is more likely
    // stale than hostile, and failing the create would be a worse experience
    // than ignoring a field it was never allowed to set. That is also why
    // the lists above are derived from what the console actually sends.
    const allowed = new Set(resource.fields)
    const doc: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (allowed.has(key) && value !== undefined) doc[key] = value
    }
    // A component or layout's declared properties (AGL-2893): a condition
    // rule whose pattern no page can match is not stored, the way a key
    // nobody allowed is not.
    if (doc['props'] !== undefined) {
      doc['props'] = withMatchableConditions(doc['props'])
    }
    // Only a component template makes a component, so only one says which
    // kind (AGL-3287); on a page or layout template the value would describe
    // nothing it makes.
    if (resourceKey === 'template' && doc['kind'] !== 'component') {
      delete doc['componentKind']
    }
    // A group is a name and nothing else (AGL-3463): no address, no first
    // version, no search snippet. Dropped like any field the kind cannot use,
    // so a group can never be stored carrying an address it will not serve.
    if (createsGroup) {
      delete doc['slug']
      delete doc['versionId']
      delete doc['seo']
    }
    /*
     * COMPRESSED AT REST (AGL-1151).
     *
     * Three of the resource kinds above seed a besigner tree at create —
     * `template`, `reusableComponent` and `form` all carry `nodes` on their
     * allow-list — and all three wrote it as a plain Firestore map. That
     * costs roughly 1.4x the bytes of the msgpack form against a hard 1 MiB
     * per-document ceiling, and "save as template" seeds this route with a
     * whole page's tree.
     *
     * One line here rather than three at the kinds, because the hazard is a
     * FOURTH kind gaining `nodes` and nobody remembering: this runs on
     * whatever the allow-list let through, so a new kind is compressed the
     * day it is added. `encodeStoredNodes` returns null for an absent field,
     * which leaves a create that carries no design untouched.
     */
    const packedNodes = encodeStoredNodes(doc['nodes'])
    if (packedNodes) doc['nodes'] = Buffer.from(packedNodes)
    // The keys the site artifact lists query by (AGL-835, AGL-3321): the name
    // keys on a screen, layout, component or template — stamped even for a
    // create with no name, so a list ordered by `nameLower` still reaches it —
    // and the stored kind a component or template is otherwise only READ as.
    // Nothing for any other kind.
    const listKeys = artifactCreateListKeys(resource.collection, doc)
    // A form is born with the fields its list queries (AGL-3330): the search
    // keys, and an explicit value for each filter a query could not answer by
    // a field's absence. `routing` is rewritten with its lead switch set.
    const formListFields =
      resourceKey === 'form'
        ? newFormListFields({
            id,
            displayName: doc['displayName'],
            slug: doc['slug'],
            routing: doc['routing'] as Parameters<typeof newFormListFields>[0]['routing'],
          })
        : {}

    /*
     * COUNT AND CREATE IN ONE TRANSACTION (AGL-2231).
     *
     * Every cap below used to be a read, then a decision, then a `create()`
     * outside any transaction — so N concurrent POSTs each read the same
     * pre-count, each found room, and each landed. A free plan's five screens
     * became fifty by sending fifty requests at once, and nothing re-counts
     * afterwards, so the extra slots were permanent. That is the
     * create-time-quota shape AGL-1383/1387/1390 chased through the COUNTING
     * RULE; this is the same defect in WHEN the rule is applied, and the
     * counting rule cannot fix it. `/api/hosts/create` already had the answer
     * for `hostLimit` (AGL-1738) and `assertCollaboratorSeats` for seats — this
     * is that treatment for the other eleven keys.
     *
     * Firestore's `Transaction.get(AggregateQuery)` takes a pessimistic lock on
     * every document the underlying query matches, so the count really is
     * serialized against a concurrent create into the same collection: the
     * loser retries, re-reads the higher count and is refused. Every read here
     * is one this route already paid for — the transaction adds contention on a
     * per-site collection, not reads.
     *
     * ALL READS BEFORE THE WRITE, which Firestore requires and which is also
     * why the document is assembled above: the transaction body must not do
     * anything between the last count and `tx.create`.
     *
     * A refusal is returned as data and rendered outside. Building a `Response`
     * inside a body that can run several times would allocate one per attempt,
     * and — worse — reads as if the transaction were a place effects happen.
     */
    /*
     * THE SAME CREATE TWICE IS ONE CREATE (AGL-4061). The id is fixed before
     * the transaction, so a body that runs again (Firestore retries one whose
     * commit it could not confirm) finds the document its own first attempt
     * wrote, and `tx.create` refused it: the console answered 409 "That id
     * already exists" for a product it had just made, and the owner, told it
     * had failed, made it again. A caller that sends its own `id` and repeats
     * the request (a retry after a dropped answer) met the same wall. So the
     * document at the id is read first: one this person made answers as made,
     * `replayed` when this request did not write it, and nothing is written
     * twice. Anyone else's document there is still refused below.
     */
    let attemptedCreate = false
    const target = collectionRef.doc(id)
    createdTarget = target
    createdBy = decoded.uid
    const refusal = await firestore.runTransaction(async (tx) => {
      const already = await tx.get(target)
      if (already.exists && already.get('createdBy') === decoded.uid) {
        // This request's own earlier attempt: the create below carries on
        // as made (its activity row included). Another request's: replayed.
        return { replayed: !attemptedCreate } as const
      }
      // ONE scan of the screens collection, two answers (AGL-1440): the plan's
      // allowance below and the flat non-page cap after it read the same rows.
      const screenRows =
        resourceKey === 'screen'
          ? await readScreenSources(hostRef, (query) => tx.get(query as any))
          : []
      // A group spends none of the plan's page allowance, so a site at its
      // page limit can still make one (AGL-3463). The flat non-page cap below
      // is what bounds how many exist.
      if (resource.quotaKey && !createsGroup) {
        // Platform-seeded starters (AGL-687) are excluded from the template
        // count: they are content WE put in the library, and charging a free
        // plan's ten-template allowance for them would leave no room for the
        // user's own work. Every other template carries source.type
        // 'authored' or 'marketplace', both of which still count.
        const used =
          resourceKey === 'template'
            ? await liveTemplateCount(tx, collectionRef)
            : resourceKey === 'screen'
              ? billableScreenIds(screenRows, routingMap).size
              : resource.softDeletes
                ? await liveCount(tx, collectionRef, org, resource.quotaKey)
                : (await tx.get(collectionRef.count())).data().count
        // Register seats are the one quota whose cap is not the org-level
        // value (AGL-1775). `seatAddons.posRegisters` is an org POOL and
        // `org.registerAllocations` says which site holds each seat, so a
        // `checkQuota(org, 'posRegisters', …)` here would read the plan cap with
        // no pool in it and refuse a site the seats it is invoiced for. This is
        // the enforcement point the decision moved onto the allocation; it did
        // not move anywhere else. Keyed by the QUOTA, which is core's billing
        // vocabulary, rather than by the kind a plugin declares against it.
        const hostAllocated = resource.quotaKey === HOST_ALLOCATED_QUOTA_KEY
        const quota = hostAllocated
          ? checkHostRegisterQuota(org, hostId, used)
          : checkQuota(org, resource.quotaKey as any, used)
        if (!quota.allowed) {
          const noun = quota.limit === 1 ? singularLabel(resource.label) : resource.label
          return {
            error:
              hostAllocated
                ? `This site can run ${quota.limit} ${noun} — ` +
                  'assign another register seat to it in Billing, or buy one'
                : `Your plan includes ${quota.limit} ${noun} — ` +
                  'upgrade in Billing for more',
          }
        }
      }
      // Flat platform cap (AGL-1360), counted from a server read for the same
      // reason the quotas above are: the number the client believed is not a
      // fact about the collection. `softDeletes` collections count LIVE docs
      // only, so deleting one frees its slot.
      if (resource.maxPerHost != null) {
        const existing = resource.softDeletes
          ? (await tx.get(collectionRef.select('deletedAt'))).docs.filter(
              (entry) => entry.get('deletedAt') == null,
            ).length
          : (await tx.get(collectionRef.count())).data().count
        if (existing >= resource.maxPerHost) {
          return {
            error: resource.parentCollection
              ? `A collection holds at most ${resource.maxPerHost} ` +
                `${resource.label} — delete some to make room`
              : `${resource.label} are capped at ${resource.maxPerHost} per site`,
          }
        }
      }
      // The same flat shape for the screens that no plan cap counts (AGL-1399,
      // AGL-1439). `kind: 'email'` is on the allow-list above because the email
      // composer must send it, and `countBillableScreens` subtracts it — so this
      // create was a document nothing bounded, repeatable in a loop on a free
      // plan. Unbounded Firestore documents rather than a bypass of anything we
      // sell, so the answer is a platform cap and NOT a plan dimension: no
      // `OrgEntitlements` key, no variation by plan, nothing re-priced.
      //
      // Keyed off the PREDICATE (`screenClaimsToBeAPage`), never off the two kind
      // values: AGL-1439 is AGL-1399 one value over, and enumerating them would
      // leave the next non-page kind unbounded again. `kind: 'template'` cannot be
      // created here at all (refused above), but it fills the same bucket by
      // demotion and by import, so it is counted here.
      if (
        resourceKey === 'screen' &&
        !screenClaimsToBeAPage({ kind: requestedKind as string })
      ) {
        const existing = nonPageScreenIds(screenRows, routingMap).size
        if (existing >= NON_PAGE_SCREEN_MAX_PER_HOST) {
          // Groups share the bucket (AGL-3463), so a refused group names them
          // first. The email sentence stays word for word: the email plugin's
          // writer refuses in these words too, and a spec holds the two equal.
          if (requestedKind === SCREEN_KIND_GROUP) {
            return {
              error:
                'This site is at its limit of ' +
                `${NON_PAGE_SCREEN_MAX_PER_HOST} page groups, email designs ` +
                'and template pages — delete some to make room',
            }
          }
          return {
            error:
              'This site is at its limit of ' +
              `${NON_PAGE_SCREEN_MAX_PER_HOST} email designs and template pages — ` +
              'delete some to make room',
          }
        }
      }
      attemptedCreate = true
      tx.create(target, {
        ...doc,
        ...listKeys,
        ...formListFields,
        ...(resourceKey === 'template' ? { source: { type: 'authored' } } : {}),
        // A destination that leaves the platform carries the uid of the
        // publisher who chose that (AGL-1881). A redirect's serve path refuses
        // an absolute destination without this stamp, which is what makes a
        // rule written before that issue — by a role the rules have since
        // refused — stop firing instead of being trusted.
        //
        // Stamped from `decoded.uid`, never from `data`: the generator refuses
        // a declaration whose allow-list carries the approver field, precisely
        // so a caller cannot supply its own provenance. It also refuses one
        // that does not require the publishing role, which the role check
        // above has enforced — so reaching this line IS the approval.
        ...(resource.externalDestination &&
        !isSitePath(doc[resource.externalDestination.field])
          ? { [resource.externalDestination.approvedByField]: decoded.uid }
          : {}),
        // An entry is born a DRAFT, decided here rather than sent (AGL-2266).
        // The rules admit an author's client create only when it is a draft;
        // routing the create through this server does not get to be the way
        // that condition stops applying, so `status` is off the allow-list
        // above and stamped instead. Publishing stays the client `updateDoc`
        // the entries rule block already gates on `canPublishHostContent`.
        ...(resourceKey === 'entry' ? { status: 'draft' } : {}),
        // The words the entries table searches by (AGL-3321), derived from
        // the title the allow-list kept, and off the allow-list itself: a
        // client that could send them could make an entry findable by words
        // it does not carry.
        ...(resourceKey === 'entry' ? entryTitleSearchFields(doc['title']) : {}),
        // What the Authors table queries (AGL-3321) — the name's key and
        // tokens, and the schema type as one word — derived the same way.
        ...(resourceKey === 'author' ? contentAuthorQueryFields(doc) : {}),
        // The constants a declared kind is born with — a product born LIVE
        // with an explicit `deletedAt: null` (AGL-3321), because its table
        // queries `deletedAt == null` and Firestore cannot match an absent
        // field. Never on the allow-list, so a duplicate never carries its
        // source's soft delete.
        ...(resource.stamps ?? {}),
        // Unconditional now that no allow-list carries them: the client cannot
        // supply either, so there is no client value left to preserve. The
        // callers already relied on this — a Timestamp does not survive the
        // JSON hop, so what they used to be able to send was junk anyway.
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        // WHO MADE THIS (AGL-118). Every artifact under a host — screens,
        // layouts, components, templates — carried no author field of any
        // kind, so nothing in the stored data could say who built a site.
        // That is not a gap a later script can close: an artifact that never
        // recorded its creator cannot be attributed afterwards without
        // inferring a name from org ownership, which is a guess about a
        // person written into what is read as an audit record.
        //
        // Stamped from `decoded.uid` and absent from every allow-list above,
        // the `externalDestinationApprovedBy` discipline exactly: provenance
        // the caller supplies is provenance the caller chose.
        createdBy: decoded.uid,
        ...contentEditStamp({ uid: decoded.uid }, Timestamp.now()),
      })
      return null
    })
    if (refusal && 'replayed' in refusal) {
      // Made by an earlier send of this same create: saved, never an error.
      if (refusal.replayed) {
        return Response.json({ ok: true, id, replayed: true }, { status: 200 })
      }
    } else if (refusal) {
      return Response.json(refusal, { status: 403 })
    }
    // The audit entry, written HERE rather than by whoever called this route
    // (AGL-118). Three template surfaces created resources through this
    // endpoint and appended nothing, so the log reported sites nobody had
    // touched — a client-written audit trail is one the client can decline to
    // write, and declining is silent. A create that reaches this line has
    // committed, so the entry records something that demonstrably happened,
    // attributed to a uid this route verified rather than one it was handed.
    //
    // After the transaction on purpose: a refused or rolled-back create must
    // not leave a row claiming it succeeded.
    await logHostActivity(
      hostId,
      { uid: decoded.uid, email: decoded.email ? String(decoded.email) : null },
      `Created ${resource.activity.noun}`,
      {
        type: resource.activity.type,
        id,
        ...(typeof doc['displayName'] === 'string' && doc['displayName']
          ? { name: doc['displayName'] as string }
          : {}),
      } satisfies HostActivityTarget,
    )
    /**
     * A KIND THAT IS LIVE THE MOMENT IT EXISTS (AGL-2573).
     *
     * Almost nothing this route creates is. A screen has no routing entry
     * until something publishes one, an entry is created `status: 'draft'`, a
     * layout or component is served only where a page places it — so their
     * creation changes nothing a visitor can reach, and announcing would spend
     * a tenant round trip per document created to drop nothing.
     *
     * A kind that declares `livePathField` — a redirect — is the opposite: a
     * routing statement over the whole site the instant it is written, which
     * is exactly why it needs the publish role above. The address it captures
     * is already cached as the page that used to answer there, so without this
     * the new rule sits behind the hour-long `tenant-data:{hostId}` backstop
     * while the manager says redirects take about thirty seconds.
     *
     * The declared path is the one worth naming — a prefix or regex rule
     * matches more, and those catch up on their own windows. It is the same
     * single-path choice `/api/screens/revalidate` makes for a redirect
     * announced from the browser.
     *
     * Not awaited, and best effort: the create has already succeeded, and a
     * cache hint must never turn it into a failure.
     */
    const livePath = resource.livePathField ? doc[resource.livePathField] : undefined
    if (typeof livePath === 'string') {
      const source = livePath.trim()
      if (source.startsWith('/')) {
        void announceLivePaths({ hostSnapshot, hostId, paths: [source] })
      }
    }
    return Response.json({ ok: true, id }, { status: 200 })
  } catch (error: any) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    if (error?.code === 6 /* ALREADY_EXISTS */) {
      // The transaction's own read above answers a replay; this catches a
      // commit Firestore made but reported as refused. Still this person's
      // document: saved, never an error (AGL-4061).
      const made = await madeBy(createdTarget, createdBy)
      if (made && createdTarget) {
        return Response.json({ ok: true, id: createdTarget.id, replayed: true }, { status: 200 })
      }
      return Response.json({ error: 'That id already exists' }, { status: 409 })
    }
    console.error(error)
    return Response.json({ error: 'Create failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }

/**
 * The live documents a soft-deleting collection holds, for a plan quota.
 *
 * A deleted document frees its slot and an archived one keeps it (AGL-3918):
 * every document less the tombstones, two aggregates inside the transaction
 * (`countLiveDocuments`). A component created here carries no `deletedAt`
 * while a marketplace copy carries an explicit `null`, and no single filter
 * matches both shapes, which is why the TOMBSTONES are what is filtered. A
 * plan whose allowance is unlimited is not counted at all: its answer is yes
 * whatever the number (AGL-3615).
 */
async function liveCount(
  tx: FirebaseFirestore.Transaction,
  collectionRef: FirebaseFirestore.CollectionReference,
  org: Parameters<typeof checkQuota>[0],
  quotaKey: string,
): Promise<number> {
  if (!Number.isFinite(checkQuota(org, quotaKey as any, 0).limit)) return 0
  return countLiveDocuments(collectionRef, (aggregate) => tx.get(aggregate), { leaveOutSamples: true })
}

/**
 * The templates `templatesPerHost` counts: every one that is not a starter's
 * page (AGL-687), less the deleted ones (AGL-3918).
 *
 * The starter exclusion is an inequality on `source.type`, and a second
 * inequality on `deletedAt` beside it would need a composite index. The
 * deleted templates are read instead, projected to `source.type`, and the
 * ones the first count included are subtracted: those that are not starters
 * and carry a `source.type` at all (the `!=` filter skips a document without
 * the field).
 */
async function liveTemplateCount(
  tx: FirebaseFirestore.Transaction,
  collectionRef: FirebaseFirestore.CollectionReference,
): Promise<number> {
  const [counted, tombstones] = await Promise.all([
    tx.get(collectionRef.where('source.type', '!=', 'starter').count()),
    tx.get(collectionRef.where(TOMBSTONE_FIELD, '!=', null).select('source.type')),
  ])
  return liveDocumentCount(counted.data().count, deletedTemplatesCounted(tombstones.docs))
}

/** "1 form", never "1 forms": a label's last word in the singular. */
function singularLabel(label: string): string {
  if (label.endsWith('ies')) return `${label.slice(0, -3)}y`
  return label.endsWith('s') ? label.slice(0, -1) : label
}
