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

import { contentEditStamp, withoutVersionPublishStamp } from '@aglyn/aglyn/app-utils/content-write-stamp'
import { holdsSiteKey, siteKeyRefusal } from '@aglyn/aglyn/app-utils/host-permissions'
import {
  checkEntitlement,
  createResourceUid,
  decodeStoredNodes,
  encodeStoredNodes,
  pluginRequestFromWeb,
} from '@aglyn/aglyn/server'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  getLockdownVerdict,
  getOrgForHost,
  isImpersonationSession,
  lockdownJsonResponse,
  logHostActivity,
  type HostActivityTarget,
} from '@aglyn/tenant-data-admin'
import { withMatchableConditions } from '@aglyn/aglyn/app-utils/reusable-prop-values'
import { firstVersionSeed } from '@aglyn/aglyn/app-utils/first-version-seed'
import { Timestamp } from 'firebase-admin/firestore'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

/**
 * The parents that carry besigner version history, and the only ones whose
 * `versions` subcollection the rules deny client `create` on (AGL-1369).
 *
 * `forms` belongs here for the same reason `components` does: a form is
 * designed, so it versions, and its dedicated rules block denies the client
 * create that would otherwise mint a version straight from the browser.
 *
 * `emailTemplates` deliberately absent: its versions hang off the host
 * catch-all, not these dedicated blocks, and the `versioning` entitlement does
 * not gate email design — the versions panel is not mounted on that besigner.
 */
const PARENTS: Record<string, string> = {
  screen: 'screens',
  layout: 'layouts',
  component: 'components',
  form: 'forms',
}

/**
 * What an activity row calls each kind.
 *
 * `HostActivityTarget['type']` has no `form` member and does not gain one
 * here: the type is a PERSISTED value read by `activity-presenter.ts`, and a
 * member no presenter branches on would render as an unlinked row. A form
 * files under `content`, which is the classification `/api/hosts/resources`
 * already gives it.
 */
const ACTIVITY_TYPE_OF: Record<string, HostActivityTarget['type']> = {
  screen: 'screen',
  layout: 'layout',
  component: 'component',
  form: 'content',
}

/**
 * Firestore's own document ceiling. Deliberately larger than the resources
 * route's 256 KB: a version doc IS the node map, and the besigner warns at
 * ~900 KB rather than refusing, so a legitimate page can arrive close to 1 MiB.
 * Capping lower here would refuse saves the product allows.
 */
const MAX_DATA_BYTES = 1024 * 1024

/**
 * Keys a client may set on a version document (AGL-1377). This route had
 * neither an allow-list nor a deny-list — `{ ...data }` went to Firestore
 * whole — which is the same bet /api/hosts/resources lost, one route over
 * and with the guard removed entirely.
 *
 * The list is every key the console's create paths send: the back-pointer
 * to the parent (whichever of the three kinds it is), the host, the label,
 * the node map, and the canvas root. `createdAt`/`updatedAt` are absent
 * because they are stamped below on every create.
 *
 * Saving a version stays client-direct and is unaffected — a save is a
 * merge-set onto the document already open, so a besigner that adds a
 * field to a version it OWNS keeps working. This governs the seed only.
 */
const VERSION_KEYS = new Set([
  'hostId',
  'screenId',
  'layoutId',
  'componentId',
  'formId',
  'displayName',
  'nodes',
  'rootId',
  // A layout or component version's declared properties, seeded by Use
  // template and by a component's first version (AGL-2932).
  'props',
])

/**
 * Creates a besigner version document (AGL-1369).
 *
 * `versioning` (Pro+) was enforced in the console only: the component checked
 * the entitlement and then wrote `versions/{new}` with the client SDK, so a
 * Free or Starter org got Pro version history by writing the document directly.
 *
 * What makes the gate enforceable is that creating a version and SAVING one
 * are different operations, which the previous analysis had backwards. An
 * ordinary canvas save is a merge-set onto the version already open
 * (`saveNodesGuarded`), so it is an update and stays client-direct on every
 * plan. A create means one more version document than there was before — and
 * "more than one" is exactly what the entitlement sells.
 *
 * So the route does not ask the client which kind of create this is. It counts
 * what already exists with the Admin SDK:
 *
 *   - No versions yet -> this is the resource's FIRST, and a resource with no
 *     version cannot be opened at all. Allowed on every plan, no entitlement.
 *   - One or more -> this is retained history. Requires `versioning`.
 *
 * That is the plan-card promise stated exactly: a Free site keeps one working
 * version per screen; Pro keeps history. A client cannot misdeclare its way
 * past it because it never gets to declare anything.
 *
 * Body: `{ hostId, kind, parentId, id?, data?, sourceVersionId? }`. Pass
 * `sourceVersionId` to snapshot an existing version — the copy is made
 * server-side from the stored document, so the node map never crosses the
 * wire and the snapshot cannot be doctored on the way past. Pass
 * `seedFromParent: true` for the resource's FIRST version seeded from the
 * resource's own stored design (`firstVersionSeed`), which is what the
 * console's Open Besigner mints for a component with no version; the native
 * apps ask for it this way because they never decode a node map (AGL-3668).
 */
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
  const kind = String(body?.kind ?? '')
  const parentCollection = PARENTS[kind]
  const parentId = String(body?.parentId ?? '')
  if (!hostId || !parentCollection || !parentId) {
    return Response.json(
      { error: 'Missing hostId or parentId, or unknown kind' },
      { status: 400 },
    )
  }
  const sourceVersionId =
    typeof body?.sourceVersionId === 'string' && body.sourceVersionId
      ? String(body.sourceVersionId)
      : undefined
  const seedFromParent = body?.seedFromParent === true && !sourceVersionId
  const data = body?.data
  if (!sourceVersionId && !seedFromParent && (!data || typeof data !== 'object' || Array.isArray(data))) {
    return Response.json(
      { error: 'Missing data (or sourceVersionId)' },
      { status: 400 },
    )
  }
  if (data && JSON.stringify(data).length > MAX_DATA_BYTES) {
    return Response.json({ error: 'Payload too large' }, { status: 413 })
  }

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
    // Same role model as the rules' canWriteHostContent, and as
    // /api/hosts/resources: host member role admin/editor.
    // `author` (AGL-2334): a new version is a DRAFT. Nothing is live until
    // the parent's `versionId` points at it, and moving that pointer is
    // exactly what the rules refuse an author. "Edit site content"
    // (`site.edit`, AGL-4047), read as the rules read it.
    if (!holdsSiteKey(hostSnapshot, decoded.uid, 'site.edit')) {
      return Response.json(
        { error: siteKeyRefusal('site.edit') },
        { status: 403 },
      )
    }

    const ownerOrg = await getOrgForHost(hostId)
    const org = (ownerOrg?.org ?? {}) as any
    // Lockdown verdict (AGL-1501): subsumes the old bare `suspendedAt` check
    // — same org read, plus the platform/host/user scopes and the distinct
    // 423 body an API consumer can tell apart from a role 403. Staff bypass
    // is the un-panic invariant.
    //
    // Audited for read-only (AGL-1625) and left deriving from the method:
    // this route dispatches on nothing and does one thing — `create()` a
    // version document. Every path below the verdict either writes or
    // returns an error, so POST → `write` is the truth and not a guess.
    const lockdown = await getLockdownVerdict({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org,
      host: hostSnapshot.data(),
    })
    if (lockdown) return lockdownJsonResponse(lockdown)

    const parentRef = hostRef.collection(parentCollection).doc(parentId)
    const parentSnapshot = await parentRef.get()
    if (!parentSnapshot.exists) {
      return Response.json({ error: 'Unknown document' }, { status: 404 })
    }

    const versionsRef = parentRef.collection('versions')
    // The count is the gate, and it is read here rather than taken on trust.
    // `limit(1)` because only "any" versus "none" matters — a full count would
    // read the whole node map of every version to answer a yes/no question.
    const existing = await versionsRef.select().limit(1).get()
    if (!existing.empty && !checkEntitlement(org, 'versioning')) {
      return Response.json(
        {
          error:
            'Version history requires a Pro plan — see Billing to upgrade',
        },
        { status: 403 },
      )
    }

    let payload: Record<string, unknown>
    if (seedFromParent) {
      // Only ever the FIRST version: with one already there, the resource
      // opens on it and a seed would be a second copy of its design.
      if (!existing.empty) {
        return Response.json(
          { error: 'This already has a version — open that one' },
          { status: 409 },
        )
      }
      const parent = parentSnapshot.data() as Record<string, unknown>
      payload = firstVersionSeed(kind, parentId, hostId, {
        nodes: decodeStoredNodes<Record<string, unknown>>(parent['nodes']),
        rootId: parent['rootId'],
        props: parent['props'],
      }) as Record<string, unknown>
    } else if (sourceVersionId) {
      const source = await versionsRef.doc(sourceVersionId).get()
      if (!source.exists) {
        return Response.json({ error: 'Source version missing' }, { status: 404 })
      }
      // The snapshot is the STORED document, and ONLY the stored document.
      // The caller gets to name it and nothing else: spreading `data` over the
      // copy would let a client send its own `nodes` and have arbitrary
      // content written under the label of a copy of something else.
      const label = (data as Record<string, unknown> | undefined)?.[
        'displayName'
      ]
      payload = {
        ...(source.data() as Record<string, unknown>),
        ...(typeof label === 'string' ? { displayName: label.slice(0, 200) } : {}),
      }
    } else {
      // Allow-listed, like the snapshot branch above already was in spirit:
      // there, the caller gets to name the copy and nothing else. Here it
      // gets the seed's declared keys and nothing else (AGL-1377).
      payload = {}
      for (const [key, value] of Object.entries(
        data as Record<string, unknown>,
      )) {
        if (VERSION_KEYS.has(key) && value !== undefined) payload[key] = value
      }
      // A seeded declaration's condition rule whose pattern no page can match
      // is not stored (AGL-2893).
      if (payload['props'] !== undefined) {
        payload['props'] = withMatchableConditions(payload['props'])
      }
    }

    const id =
      typeof body?.id === 'string' && body.id
        ? String(body.id).slice(0, 64)
        : createResourceUid()
    /*
     * COMPRESSED AT REST, like every besigner save of the same document.
     *
     * This route is where a version is BORN, and it wrote `nodes` as a plain
     * Firestore map — so a screen, layout, component or form arrived plain and
     * only became msgpack when somebody happened to open it and press Save.
     * A tree costs roughly 1.4x as many bytes stored that way, against a hard
     * 1 MiB per-document ceiling, and the seed a template hands this route is
     * a whole page.
     *
     * `encodeStoredNodes` passes ALREADY-encoded input through, which is what
     * makes the snapshot branch above safe: `source.data()` hands back a
     * Buffer for a compressed source, and msgpack of msgpack decodes to
     * nothing any reader understands.
     */
    const packed = encodeStoredNodes(payload['nodes'])
    if (packed) payload['nodes'] = Buffer.from(packed)

    await versionsRef.doc(id).create({
      // A copied version has not been published by anyone yet.
      ...withoutVersionPublishStamp(payload),
      // Stamped server-side, like every other create route: a client clock is
      // not a fact about when the version was made.
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      // WHO MADE THIS (AGL-118), on the same footing as the resource route's
      // stamp: an artifact that does not record its creator cannot be
      // attributed later without guessing.
      createdBy: decoded.uid,
      ...contentEditStamp({ uid: decoded.uid }, Timestamp.now()),
    })
    /*==========================================
     * THE COUNT THAT GATES THE ENTITLEMENT ALSO NAMES THE EVENT (AGL-118).
     *
     * This route creates version documents for two different acts and only
     * one of them is an event:
     *
     *  - `existing.empty` — the resource's FIRST version, minted as part of
     *    creating the resource. A page built from a template writes its
     *    screen, its first version and its route as ONE act, and
     *    /api/hosts/resources has already recorded it. A row here would be an
     *    invented second event, and on a template that seeds a dozen screens
     *    it would double a feed that is read to see what somebody did.
     *
     *  - otherwise — a RETAINED version. This is the Pro restore point:
     *    somebody opened the versions panel, named a snapshot, and now has
     *    history they did not have before. Nothing logged it, on either side
     *    of the wire — the besigner's panel never called the client logger,
     *    so the one act on this route a person deliberately performs was the
     *    one act with no record at all.
     *
     * `existing` is already read above as the entitlement gate, so the
     * discriminator costs nothing and cannot drift away from the thing it
     * describes: whatever counts as "more than one version" for billing is
     * exactly what counts as a retained version here.
     *
     * After the `create()`, which throws ALREADY_EXISTS into the 409 below —
     * a row written first would claim a version that does not exist.
     *=========================================*/
    if (!existing.empty) {
      const label = payload['displayName']
      await logHostActivity(
        hostId,
        { uid: decoded.uid, email: decoded.email ? String(decoded.email) : null },
        `Created a version of the ${kind}`,
        {
          type: ACTIVITY_TYPE_OF[kind] ?? 'content',
          id: parentId,
          versionId: id,
          ...(typeof label === 'string' && label ? { name: label } : {}),
        },
      )
    }

    return Response.json({ ok: true, id }, { status: 200 })
  } catch (error: any) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    if (error?.code === 6 /* ALREADY_EXISTS */) {
      return Response.json({ error: 'That id already exists' }, { status: 409 })
    }
    console.error(error)
    return Response.json({ error: 'Create failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
