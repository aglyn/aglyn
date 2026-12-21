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

import { holdsSiteKey, siteKeyRefusal } from '@aglyn/aglyn/app-utils/host-permissions'
import { contentEditStamp } from '@aglyn/aglyn/app-utils/content-write-stamp'
import {
  COLLECTIONS_MAX_PER_HOST,
  createResourceUid,
  hostCollectionKind,
  pluginRequestFromWeb,
  SCREEN_KIND_EMAIL,
  SCREEN_KIND_ERROR,
  SCREEN_KIND_GROUP,
  SCREEN_KIND_TEMPLATE,
  screenClaimsToBeAPage,
  type ScreenPageClaim,
} from '@aglyn/aglyn/server'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  getLockdownVerdict,
  isImpersonationSession,
  lockdownJsonResponse,
  logHostActivity,
} from '@aglyn/tenant-data-admin'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { COLLECTION_TEMPLATE_SCREEN_FIELDS } from '../../../../constants/collection-templates'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import {
  announceCollectionChange,
  collectionLivePaths,
} from '../../../../utils/server/announce-collection-change'

/** Roles allowed to write host content — mirrors canWriteHostContent(). */
// `author` (AGL-2334) manages the collection's SHAPE — creating one, naming
// it, assigning its template. What an author cannot do is publish an ENTRY,
// which is a client-direct write this route never touches and the rules
// refuse on `status`/`publishedAt`/`publishAt`.
//
// AGL-2497 asked for a settable — specifically a BACKDATABLE — publish date,
// and this refusal is deliberately unchanged by it. The refusal was never
// what stood in the way: this route governs the COLLECTION document, an
// entry's `publishedAt` is not a field it can write for anybody, and opening
// it would have created a second, weaker writer beside the one that already
// works. The authorised path already existed —
// `canPublishHostContent(hostId)` in the entries rule block admits an admin
// or an editor's client-direct `updateDoc` of `publishedAt` and refuses an
// `author`'s — and what was missing was a CONTROL that wrote it. The console
// now has one (the Publish date dialog on /content). Nothing here is looser
// than it was.

/** Keys the client may set; everything else is dropped rather than trusted. */
const CONTENT_KEYS = new Set(['displayName', 'slug'])
const CATALOG_KEYS = new Set([
  'name',
  'slug',
  'description',
  'mode',
  'productIds',
  'rules',
  'matchAll',
  'imageUrl',
  'order',
])

/**
 * A template-pointer write, normalized: screen id to set, or `null` to clear.
 * A key absent from the request is left alone — the entry select sends two
 * (`entryScreenId` plus the superseded `templateScreenId`), the list select
 * sends one, and neither should disturb the other.
 */
type PointerWrite = Record<string, string | null>

function readPointerWrite(data: Record<string, unknown>): PointerWrite {
  const write: PointerWrite = {}
  for (const field of COLLECTION_TEMPLATE_SCREEN_FIELDS) {
    if (!(field in data)) continue
    const value = data[field]
    // `''` has meant "cleared" in older documents, and `deleteField()` is what
    // the console used to send; both arrive here as an intent to clear.
    write[field] = typeof value === 'string' && value.trim() ? value.trim() : null
  }
  return write
}

/**
 * The pointers that designate an ENTRY template — the screens that are not
 * pages of the site (AGL-1400).
 *
 * `listScreenId` is deliberately absent. `/{collectionSlug}` renders a list
 * template as an ordinary designed page (AGL-1387), so it stays `kind: 'page'`,
 * stays billable, and stays served. That also closes by ARITHMETIC the door
 * AGL-1390 had to close by refusal: a `listScreenId` on a catalog-kind or
 * slugless collection — where AGL-1387's condition stopped — now excuses
 * nothing at all, because it converts nothing.
 *
 * Not converting is only half of it, though. Because the list pointer leaves
 * the screen as it found it, it also never asked what it found — and a screen
 * that is ALREADY a template is served at `/{collectionSlug}` for free. That
 * is the refusal in {@link writeTemplatePointers} (AGL-3107).
 */
const ENTRY_TEMPLATE_FIELDS = ['entryScreenId', 'templateScreenId'] as const

/** The pointer that designates a LIST template — the one that stays a page. */
const LIST_TEMPLATE_FIELD = 'listScreenId'

/** The two fields {@link screenClaimsToBeAPage} reads, off a screen snapshot. */
interface ScreenFacts extends ScreenPageClaim {
  displayName?: unknown
}

/**
 * Why this screen is not a page of the site — `null` when it is one.
 *
 * The VERDICT is `screenClaimsToBeAPage`'s, the same predicate
 * `countBillableScreens` subtracts by and `getScreen` refuses by; what is added
 * here is only the phrase for the refusal, because "that screen cannot be a
 * list screen" is unactionable to somebody who picked it out of a select that
 * offered every screen on the site. Deliberately NOT a second reading of
 * `kind`: if the predicate says the screen is a page, this returns `null`
 * whatever the fields say.
 */
function nonPageScreenReason(screen: ScreenFacts): string | null {
  if (screenClaimsToBeAPage(screen)) return null
  if (screen.deletedAt != null) return 'a deleted page'
  if (screen.kind === SCREEN_KIND_EMAIL) return 'an email design'
  if (screen.kind === SCREEN_KIND_TEMPLATE) return 'a collection entry template'
  if (screen.kind === SCREEN_KIND_ERROR) return 'an error page'
  if (screen.kind === SCREEN_KIND_GROUP) return 'a page group'
  return 'not a page of this site'
}

/**
 * Assigning, moving or clearing a collection's template screens — and where a
 * page becomes a template (AGL-1400).
 *
 * Until AGL-1400 this route was the second enforcement point for
 * `screensPerHost`: the pointer was what excused a screen from the count, so
 * pointing it lowered the count and clearing it raised one, and AGL-1390 had to
 * evaluate every write against the state it would leave and REFUSE the raise.
 * The refusal was correct and it was also the wrong shape — it could tell
 * somebody they were not allowed to stop using a template until they deleted a
 * page.
 *
 * The pointer is a pointer again. What the write now does is stamp the SCREEN:
 * designating an entry template demotes it to `kind: 'template'`, which is a
 * property of its own document, and from then on nothing about the collection
 * decides what the site pays. Consequences worth stating:
 *
 *  - **No cap check here, in either direction.** Demotion lowers the count;
 *    clearing or moving a pointer changes nothing, because the screen let go of
 *    stays a template. Promotion — the one write that raises the count — is the
 *    deliberate act on /api/hosts/screens, checked exactly like a create.
 *  - **A cleared pointer leaves an orphan template**, not a page. That is the
 *    asymmetry on purpose: nobody is refused a pointer edit, and getting the
 *    page back is one explicit click that meets the same gate a create does.
 *  - **An email document is never converted.** Overwriting `kind` there would
 *    move it off the Emails page — a destructive edit dressed as a quota one.
 *    Since AGL-3107 that exclusion is the page CLAIM rather than two kinds by
 *    name, so an error screen keeps its slot binding for the same reason.
 *  - **A list screen must already be a page** (AGL-3107), because this is the
 *    pointer that does not stamp the screen: it installs whatever it names at
 *    `/{collectionSlug}`, and a template, an email or a deleted screen is one
 *    the site would serve without paying for.
 */
async function writeTemplatePointers(options: {
  firestore: FirebaseFirestore.Firestore
  hostRef: FirebaseFirestore.DocumentReference
  collectionId: string
  write: PointerWrite
  // Carried in rather than resolved here (AGL-118). This function commits a
  // write that changes what the site serves, so it owes the log an entry —
  // and the only uid worth writing is the one the handler VERIFIED.
  actor: { uid: string; email?: string | null }
}): Promise<Response> {
  const { firestore, hostRef, collectionId, write, actor } = options
  const collectionRef = hostRef.collection('collections').doc(collectionId)
  const [screensSnapshot, target] = await Promise.all([
    hostRef.collection('screens').select('kind', 'deletedAt', 'displayName').get(),
    collectionRef.get(),
  ])
  if (!target.exists) {
    return Response.json({ error: 'Unknown collection' }, { status: 404 })
  }

  const screens = new Map<string, ScreenFacts>(
    screensSnapshot.docs.map((screen) => [
      screen.id,
      {
        kind: screen.get('kind') as string | undefined,
        deletedAt: screen.get('deletedAt'),
        displayName: screen.get('displayName'),
      },
    ]),
  )
  for (const [field, value] of Object.entries(write)) {
    if (!value) continue
    const screen = screens.get(value)
    // A pointer at a screen this host does not have designates nothing, so it
    // would leave a dangling reference the tenant runtime resolves to a 404.
    // Rejected rather than stored.
    if (!screen) {
      return Response.json({
        error: `No page ${value} on this site (${field})`,
      }, { status: 400 })
    }
    // A page GROUP (AGL-3463) is a folder in the Pages list with no design of
    // its own, so no pointer may name one — entry or list. An entry template
    // that is a group renders every entry from a version that does not exist.
    if (screen.kind === SCREEN_KIND_GROUP) {
      const name =
        typeof screen.displayName === 'string' && screen.displayName
          ? screen.displayName
          : value
      return Response.json({
        error:
          `${name} is a page group, which has no design of its own to ` +
          'render this collection with. Pick a page instead.',
      }, { status: 400 })
    }
    /*==========================================
     * A LIST SCREEN MUST BE A PAGE (AGL-3107).
     *
     * The list pointer is the one that does NOT demote what it names, because
     * `/{collectionSlug}` renders that exact screen (AGL-1387): a list
     * template is a designed, reachable page and the plan keeps paying for it.
     * Nothing checked what the screen already WAS, so the demotion this route
     * performs was also a supply — designate a page as one collection's ENTRY
     * template (stamped `kind: 'template'`, and it stops counting), then point
     * a SECOND collection's list at it. `composeCollectionTemplatePage` asks
     * for it with `allowTemplate`, so the site serves it at `/{slug}` while
     * `screenClaimsToBeAPage` keeps it off the bill — one such page per content
     * collection, up to `COLLECTIONS_MAX_PER_HOST`.
     *
     * Refused rather than billed: a screen that is not a page of the site is
     * not a page this route may install as one, and inventing a charge for a
     * misconfiguration would make the pointer an input to the count again —
     * the join AGL-1400 spent four issues removing.
     *
     * Unconditional, and not narrowed to slugged content collections the way
     * the RENDERING condition is. Whether the route exists today is a fact on
     * the collection document, which an ordinary rename can change; a rule
     * that reads it is the same editable join in a smaller hat.
     *
     * The ENTRY pointers are deliberately not held to this. An entry template
     * is unbilled by design — that is what the demotion below means — so
     * naming one buys nothing, and re-pointing an orphaned template at a second
     * collection is how a collection starts from an existing design (AGL-3102).
     *=========================================*/
    if (field !== LIST_TEMPLATE_FIELD) continue
    const reason = nonPageScreenReason(screen)
    if (reason) {
      const name =
        typeof screen.displayName === 'string' && screen.displayName
          ? screen.displayName
          : value
      return Response.json({
        error:
          `${name} is ${reason}, so it cannot be a list page — it would ` +
          'serve this collection a page the site does not pay for. Pick a ' +
          'regular page, or convert this one back to a regular page first.',
      }, { status: 400 })
    }
  }

  const update: Record<string, unknown> = { updatedAt: Timestamp.now() }
  for (const [field, value] of Object.entries(write)) {
    update[field] = value ?? FieldValue.delete()
  }

  // Only a PAGE is demoted, which is the same question asked of the list
  // pointer above and one the two named kinds only half answered (AGL-3107).
  // An email document was already excluded by name — overwriting `kind` there
  // moves it off the Emails page — and a screen that is already a template has
  // nothing to stamp. What the name list missed is `kind: 'error'`: stamping
  // `template` over an error screen unbinds the host's own 404, because the
  // error render path resolves it WITHOUT `allowTemplate` and a template is a
  // 404 to every caller that does.
  const demote = new Set<string>()
  for (const field of ENTRY_TEMPLATE_FIELDS) {
    const screenId = write[field]
    if (!screenId) continue
    const screen = screens.get(screenId)
    if (!screen || !screenClaimsToBeAPage(screen)) continue
    demote.add(screenId)
  }

  const batch = firestore.batch()
  batch.update(collectionRef, update)
  for (const screenId of demote) {
    batch.update(hostRef.collection('screens').doc(screenId), {
      kind: SCREEN_KIND_TEMPLATE,
      ...contentEditStamp({ uid: actor.uid }, Timestamp.now()),
    })
  }
  await batch.commit()
  // The entry template renders every entry page and the list screen every
  // listing, and a demoted screen stops answering at its own address — all
  // of them cached for an hour otherwise (AGL-3386). Best effort.
  await announceCollectionChange({
    firestore,
    hostId: hostRef.id,
    collectionId,
    screenIds: [...demote],
  })
  /*==========================================
   * AFTER THE COMMIT (AGL-118), and this action logs at all because the
   * pointer edit is not the cosmetic one it looks like.
   *
   * Designating an entry template DEMOTES a screen: it stops being a page of
   * the site, stops being served at its own route, and stops being billable.
   * A visitor who had that URL now gets a 404, and nothing said so anywhere —
   * the two earlier returns are refusals (an unknown collection, a pointer at
   * a screen this site does not have) where nothing was demoted at all.
   *
   * The demoted ids go in the entry rather than only in the response, because
   * the response is read once by the browser that asked and the log is what
   * anyone reads afterwards.
   *=========================================*/
  await logHostActivity(
    hostRef.id,
    actor,
    demote.size
      ? `Assigned collection template screens (${demote.size} converted)`
      : 'Changed collection template screens',
    {
      type: 'content',
      id: collectionId,
      ...(typeof target.get('displayName') === 'string' &&
      target.get('displayName')
        ? { name: String(target.get('displayName')) }
        : typeof target.get('name') === 'string' && target.get('name')
          ? { name: String(target.get('name')) }
          : {}),
    },
  )
  return Response.json({
    ok: true,
    id: collectionId,
    ...(demote.size ? { converted: [...demote] } : {}),
  }, { status: 200 })
}

/**
 * Collection create/rename with a transactional slug claim (AGL-978).
 *
 * A collection's slug is its public address — `/{slug}` for content,
 * `/collections/{slug}` for catalog — and it was only ever checked in the
 * browser against the list on screen (AGL-957). Two editors naming the same
 * thing at once both won, and the loser became unreachable with no error
 * anywhere. The site subdomain has the same property and is claimed
 * server-side for the same reason (AGL-642).
 *
 * Uniqueness is per host AND per kind: the two kinds have separate URL
 * namespaces (AGL-954), so `/blog` and `/collections/blog` may coexist.
 * The read and the write share one transaction, so a concurrent create
 * cannot slip between them.
 *
 * A third action, `templates`, owns the collection's three template-screen
 * pointers — see {@link writeTemplatePointers}. It arrived as an enforcement
 * point (AGL-1390: the pointer was an input to `screensPerHost`) and AGL-1400
 * took that job away from it; what it still owns is the CONVERSION that goes
 * with designating an entry template, which is a fact about the screen and so
 * must be stamped server-side.
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }

  const hostId = String(body?.hostId ?? '')
  const action = String(body?.action ?? '')
  const kind = String(body?.kind ?? '')
  const data = (body?.data ?? {}) as Record<string, unknown>
  if (!hostId) return Response.json({ error: 'Missing hostId' }, { status: 400 })
  if (action !== 'create' && action !== 'update' && action !== 'templates') {
    return Response.json({ error: 'Unknown action' }, { status: 400 })
  }
  // `templates` names no new document, so it carries neither a kind nor a
  // slug — both are frozen on this document anyway, and this action is the
  // one that must never touch them.
  const pointerWrite = action === 'templates' ? readPointerWrite(data) : {}
  let slug = ''
  if (action === 'templates') {
    if (!Object.keys(pointerWrite).length) {
      return Response.json({
        error: 'No template pointer in the request',
      }, { status: 400 })
    }
  } else {
    if (kind !== 'content' && kind !== 'catalog') {
      return Response.json({ error: 'Unknown collection kind' }, { status: 400 })
    }
    slug = String(data.slug ?? '').trim().toLowerCase()
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      return Response.json({
        error: 'Slug must be lowercase letters, numbers, and dashes',
      }, { status: 400 })
    }
  }

  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)

    const isStaff = decoded['staff'] === true
    const hostSnapshot = await hostRef.get()
    if (!isStaff) {
      if (!hostSnapshot.exists) {
        return Response.json({ error: 'Unknown site' }, { status: 404 })
      }
      // "Edit site content" (`site.edit`, AGL-4047), read as the rules read it.
      if (!holdsSiteKey(hostSnapshot, decoded.uid, 'site.edit')) {
        return Response.json({ error: siteKeyRefusal('site.edit') }, { status: 403 })
      }
      const orgId = hostSnapshot.get('orgId') as string | undefined
      const orgData = orgId
        ? (await firestore.collection('orgs').doc(orgId).get()).data()
        : undefined
      // Lockdown verdict (AGL-1501): subsumes the old bare `suspendedAt`
      // check — same reads, plus platform/host/user scopes and the distinct
      // 423 body. This branch is non-staff only, so no bypass flag needed.
      //
      // Audited for read-only (AGL-1625) and left deriving from the method.
      // Three actions reach this point — `create`, `update`, `templates` —
      // and all three mutate (the first two through the slug transaction,
      // the third through `writeTemplatePointers`). Any fourth value is
      // refused as unknown before the verdict runs, so the branch below the
      // verdict cannot be a read.
      const lockdown = await getLockdownVerdict({
        request,
        uid: decoded.uid,
        org: orgData,
        host: hostSnapshot.data(),
      })
      if (lockdown) return lockdownJsonResponse(lockdown)
    }

    if (action === 'templates') {
      const collectionId = String(body?.id ?? '')
      if (!collectionId) {
        return Response.json({ error: 'Missing id' }, { status: 400 })
      }
      return await writeTemplatePointers({
        firestore,
        hostRef,
        collectionId,
        write: pointerWrite,
        actor: {
          uid: decoded.uid,
          email: decoded.email ? String(decoded.email) : null,
        },
      })
    }

    const id = action === 'create' ? createResourceUid() : String(body?.id ?? '')
    if (action === 'update' && !id) {
      return Response.json({ error: 'Missing id' }, { status: 400 })
    }

    const allowed = kind === 'content' ? CONTENT_KEYS : CATALOG_KEYS
    const fields: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(data)) {
      if (allowed.has(key) && value !== undefined) fields[key] = value
    }
    fields.slug = slug
    fields.kind = kind

    const collectionsRef = hostRef.collection('collections')
    // What the collection answers BEFORE the write: on a rename these are the
    // addresses it moves away from, which nothing can name afterwards.
    const before =
      action === 'update'
        ? await collectionLivePaths({ firestore, hostId, collectionId: id }).catch(
            () => [],
          )
        : []
    const result = await firestore.runTransaction(async (transaction) => {
      // The claim: same host, same slug, same kind, different document. Read
      // and write share the transaction, so a concurrent create that would
      // collide is retried rather than admitted.
      const sameSlug = await transaction.get(
        collectionsRef.where('slug', '==', slug).limit(10),
      )
      const clash = sameSlug.docs.find(
        (docSnapshot) =>
          docSnapshot.id !== id &&
          hostCollectionKind(docSnapshot.data()) === kind,
      )
      if (clash) return { taken: true as const }

      const docRef = collectionsRef.doc(id)
      if (action === 'create') {
        /**
         * The flat platform cap (AGL-2266), counted inside the transaction
         * that already owns the slug claim — so it is serialized against a
         * concurrent create for free, which is the AGL-2231 property this
         * route happened to have before it had a number to enforce.
         *
         * Not `collectionsPerHost`. AGL-1387 declined that as a PLAN
         * dimension and nothing here re-opens it: no `OrgEntitlements` key,
         * no variation by plan, nothing on the price list. What it bounds is
         * infrastructure — it is the other half of
         * `ENTRIES_MAX_PER_COLLECTION`, because a per-collection entry
         * ceiling behind an unbounded supply of collections is the same
         * unbounded store spelled differently.
         *
         * ALL READS BEFORE THE WRITE: this is the last read in the body.
         */
        const held = (await transaction.get(collectionsRef.count())).data()
          .count
        if (held >= COLLECTIONS_MAX_PER_HOST) {
          return { overCap: true as const }
        }
        transaction.create(docRef, { ...fields, createdAt: Timestamp.now() })
      } else {
        const existing = await transaction.get(docRef)
        if (!existing.exists) return { missing: true as const }
        // A rename must not silently change what the document IS.
        if (hostCollectionKind(existing.data()) !== kind) {
          return { wrongKind: true as const }
        }
        transaction.set(
          docRef,
          { ...fields, updatedAt: Timestamp.now() },
          { merge: true },
        )
      }
      return { ok: true as const }
    })

    if ('taken' in result) {
      return Response.json({
        error:
          kind === 'content'
            ? `Another collection already serves /${slug}`
            : `Another collection already serves /collections/${slug}`,
      }, { status: 409 })
    }
    if ('overCap' in result) {
      return Response.json({
        error:
          `This site holds the maximum of ${COLLECTIONS_MAX_PER_HOST} ` +
          'collections — delete one to make room',
      }, { status: 403 })
    }
    if ('missing' in result) {
      return Response.json({ error: 'Unknown collection' }, { status: 404 })
    }
    if ('wrongKind' in result) {
      return Response.json({
        error: 'That collection belongs to a different part of the console',
      }, { status: 409 })
    }
    /*==========================================
     * MOVED OFF THE BROWSER (AGL-118).
     *
     * The console used to append `Created collection` / `Updated collection`
     * from the card that calls this route, which made the audit trail a thing
     * the caller opted into: a second surface reaching this endpoint — the
     * template dialog's bulk create already does — logged nothing, and a
     * dropped client write was indistinguishable from no collection having
     * been made. The client calls are gone in the same change, so there is
     * exactly one writer and no de-duplication to do.
     *
     * The terminal branch is HERE and not inside the transaction. The
     * transaction can return four verdicts, three of which are refusals a
     * client cannot tell apart from success without reading the body — a slug
     * another collection holds, the per-site collection ceiling, a missing
     * document, and a rename that would change what the document is. It also
     * RETRIES: Firestore re-runs the callback on contention, so a log call
     * inside it writes one entry per attempt and a busy site quietly gets
     * duplicates. Past every verdict, the write has committed exactly once.
     *=========================================*/
    // The slug is the first segment of every page the collection serves, and
    // its categories name the listings: drop the old addresses and the new
    // (AGL-3386). A create drops too — its address may be holding a cached
    // 404 from before the collection existed. Best effort.
    await announceCollectionChange({ firestore, hostId, collectionId: id, before })
    await logHostActivity(
      hostId,
      { uid: decoded.uid, email: decoded.email ? String(decoded.email) : null },
      action === 'create' ? 'Created collection' : 'Updated collection',
      {
        type: 'content',
        id,
        ...(typeof fields['displayName'] === 'string' && fields['displayName']
          ? { name: fields['displayName'] as string }
          : typeof fields['name'] === 'string' && fields['name']
            ? { name: fields['name'] as string }
            : {}),
      },
    )
    return Response.json({ ok: true, id }, { status: 200 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Collection save failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
