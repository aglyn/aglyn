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

import { pluginRequestFromWeb } from '@aglyn/aglyn/server'
import {
  isSiblingNameTaken,
  normalizeFolderName,
  resolveMediaFolderPath,
} from '@aglyn/aglyn/server'
import {
  currentDownloadUrlForObject,
  emailUnverifiedResponse,
  firebaseAdmin,
  isImpersonationSession,
  mediaDerivedObjectPaths,
  rotateDownloadTokenForObject,
} from '@aglyn/tenant-data-admin'
import { randomUUID } from 'crypto'
import {
  folderStoragePath,
  mediaObjectPath,
  resolveMediaScope,
  customMetadataStorageMap,
  sanitizeCustomMetadata,
  mediaCdnPathUpdate,
  scopeCascadeSlice,
  isFolderScopePreviewRequest,
  scopeAllows,
} from '../../../../utils/server/media-scope'
import { moveAssetsWithinBudget } from '../../../../utils/server/media-move'
import {
  mediaSharingChoiceFrom,
  mediaSharingChoiceFromScope,
  writeMediaSharing,
} from '../../../../utils/server/media-sharing'
import { resolvePluginMediaPublishRefusal } from '@aglyn/aglyn/plugin-manager/plugin-media-publish'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import {
  MEDIA_ALT_MAX_LENGTH,
  mediaFilterKeys,
  normalizeMediaTags,
} from '@aglyn/aglyn/app-utils/media-metadata'
import {
  MEDIA_FOLDER_MAX_DEPTH,
  folderDepth,
  newMediaFolderDoc,
} from '@aglyn/aglyn/app-utils/media-folders'
import {
  createResourceUid,
  defaultMediaScopeOf,
  defaultScopeForNewResource,
} from '@aglyn/aglyn/server'

/** Bounded per request — console-triggered admin op, not a batch job. */
const MAX_ASSETS_PER_OP = 500
/** Firestore's hard cap on writes in one batched commit. */
const FIRESTORE_BATCH_LIMIT = 500

/**
 * A subtree holding more assets than one request may move. Its message is
 * copy for the person who asked, so the handler answers it as a 422 with that
 * copy instead of letting it ride the fixed 500.
 */
class FolderTooLargeError extends Error {
  constructor() {
    super('Folder too large to move in one operation')
    this.name = 'FolderTooLargeError'
  }
}

/**
 * Folder mutations that move REAL Storage objects (org DAM work): the
 * bucket tree mirrors the library tree, so renaming or deleting a folder
 * relocates every asset underneath to its new prefix — copy (token
 * preserved), variants alongside, doc `url`/`storagePath` updated, old
 * object deleted. Legacy flat-path assets adopt real paths on their
 * first folder operation. Actions:
 *
 * - `rename` {folderId, name}
 * - `delete` {folderId} — children and assets move up to the parent
 * - `move-assets` {mediaIds, folderId|null} — the grid's move/drag
 * - `custom-metadata` {mediaId, customMetadata} — user key/value pairs,
 *   written to the Storage object (token preserved) and the doc (AGL-822)
 * - `set-scope` {folderId, visibleTo, cascade?, preview?, chunkStart?,
 *   chunkSize?} — the folder sharing cascade (AGL-1045); `preview` counts
 *   the subtree without writing, the cursor pair makes it resumable
 * - `set-sharing` {choice, mediaIds} or {choice, folderId, cascade?,
 *   preview?, chunkStart?, chunkSize?} — who files and folders are shared
 *   with, all sites except some included (AGL-4047); `set-scope` is an older
 *   client's spelling of it for a folder
 * - `create-folder` {name, parentId|null, forHostId?} — the library's New
 *   folder, with its name, depth and sibling checks and the org's default
 *   sharing (AGL-3668, the native apps)
 * - `ensure-folder-path` {path: string[], forHostId?} — the folder at that
 *   path of names from the root, each level created when missing, for an
 *   upload a plugin files without opening the library (a CRM call recording
 *   lands in CRM / Calls)
 * - `update-details` {mediaId, fileName?, alt?, description?, tags?} — the
 *   details drawer's save, with the library's filter and search keys
 *   re-derived from the document it leaves (AGL-3668, the native apps)
 */
async function handler(request: Request): Promise<Response> {
  const { method, query, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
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
    // lockdown-423: via apps/console/utils/server/media-scope.ts — the scope
    // resolver runs the verdict on the org/host docs it already reads and
    // hands the 423 refusal back as `error.response`.
    const { scope, error } = await resolveMediaScope(body, query, decoded.uid, {
      staff: decoded['staff'] === true,
      // AGL-1694: five of this route's six actions write, and so does the
      // sixth unless it is the `set-scope` PREVIEW — which walks the subtree,
      // counts it, and returns before the cascade, so a read-only lock must
      // pass it. Declared per REQUEST rather than per route because the route
      // is not a read; the verdict still runs here, unconditionally, above
      // every branch, and every shape but that one is a `write`.
      intent: isFolderScopePreviewRequest(body) ? 'read' : 'write',
    })
    if (!scope) {
      return (
        error?.response ??
        Response.json({ error: error?.message ?? 'Bad request' }, { status: error?.status ?? 400 })
      )
    }
    const bucket = firebaseAdmin
      .app()
      .storage()
      .bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET)
    const scopeRef = scope.scopeRef
    const foldersRef = scopeRef.collection('mediaFolders')
    const mediaRef = scopeRef.collection('media')

    /** Moves one asset (object + variants) to its expected prefix. */
    const relocateAsset = async (
      mediaSnapshot: FirebaseFirestore.DocumentSnapshot,
    ) => {
      const path = await folderStoragePath(
        scopeRef,
        (mediaSnapshot.get('folderId') as string | null) ?? null,
      )
      const expectedPath =
        `${scope.base}/media/` + (path ? `${path}/` : '') + mediaSnapshot.id
      const currentPath = mediaObjectPath(mediaSnapshot, scope.base)
      if (currentPath === expectedPath) return
      const source = bucket.file(currentPath)
      const [exists] = await source.exists()
      if (!exists) {
        // Metadata-only asset (or already moved) — just track the path.
        await mediaSnapshot.ref.set(
          { storagePath: expectedPath },
          { merge: true },
        )
        return
      }
      await source.copy(bucket.file(expectedPath))
      const [metadata] = await bucket.file(expectedPath).getMetadata()
      let token = (metadata?.metadata as any)?.firebaseStorageDownloadTokens
      if (!token) {
        token = randomUUID()
        await bucket.file(expectedPath).setMetadata({
          metadata: { firebaseStorageDownloadTokens: token },
        })
      }
      const url =
        `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/` +
        `${encodeURIComponent(expectedPath)}` +
        `?alt=media&token=${token}`
      // Every derived object moves with the original (AGL-3486) — the display
      // copy, and a film's poster and renditions, which this used to leave at
      // the old prefix where the CDN no longer looks.
      const derivedTo = mediaDerivedObjectPaths(expectedPath, mediaSnapshot)
      await Promise.all(
        mediaDerivedObjectPaths(currentPath, mediaSnapshot).map(
          async (from, index) => {
            await bucket
              .file(from)
              .copy(bucket.file(derivedTo[index]))
              .catch(() => undefined)
            await bucket
              .file(from)
              .delete()
              .catch(() => undefined)
          },
        ),
      )
      await source.delete().catch(() => undefined)
      await mediaSnapshot.ref.set(
        { url, storagePath: expectedPath },
        { merge: true },
      )
    }

    /** Every asset filed in the folder or any of its descendants. */
    const subtreeAssets = async (rootFolderId: string) => {
      const folders = await foldersRef.limit(500).get()
      const childrenByParent = new Map<string | null, string[]>()
      for (const folder of folders.docs) {
        const parent = (folder.get('parentId') as string | null) ?? null
        childrenByParent.set(parent, [
          ...(childrenByParent.get(parent) ?? []),
          folder.id,
        ])
      }
      const ids = [rootFolderId]
      for (let index = 0; index < ids.length; index += 1) {
        ids.push(...(childrenByParent.get(ids[index]) ?? []))
      }
      const snapshots: FirebaseFirestore.QueryDocumentSnapshot[] = []
      for (let index = 0; index < ids.length; index += 30) {
        const chunk = ids.slice(index, index + 30)
        const page = await mediaRef.where('folderId', 'in', chunk).get()
        snapshots.push(...page.docs)
        if (snapshots.length > MAX_ASSETS_PER_OP) {
          throw new FolderTooLargeError()
        }
      }
      return snapshots
    }

    const action = String(body?.action ?? '')

    if (action === 'rename') {
      const folderId = String(body?.folderId ?? '')
      const name = normalizeFolderName(String(body?.name ?? ''))
      if (!folderId || !name) {
        return Response.json({ error: 'Missing folderId or name' }, { status: 400 })
      }
      const folderSnapshot = await foldersRef.doc(folderId).get()
      if (!folderSnapshot.exists) {
        return Response.json({ error: 'Unknown folder' }, { status: 404 })
      }
      const siblings = await foldersRef.limit(500).get()
      if (
        isSiblingNameTaken(
          name,
          (folderSnapshot.get('parentId') as string | null) ?? null,
          siblings.docs.map((docSnapshot) => ({
            $id: docSnapshot.id,
            ...docSnapshot.data(),
          })) as any,
          folderId,
        )
      ) {
        return Response.json({ error: 'A folder with that name already exists here' }, { status: 409 })
      }
      // Walked BEFORE the rename lands: a subtree too large to move is refused
      // with nothing written, rather than renamed and then refused.
      const assets = await subtreeAssets(folderId)
      await foldersRef.doc(folderId).update({ name })
      // The rename changed every descendant's real prefix — relocate.
      for (const asset of assets) await relocateAsset(asset)
      return Response.json({ ok: true, moved: assets.length }, { status: 200 })
    }

    if (action === 'delete') {
      const folderId = String(body?.folderId ?? '')
      if (!folderId) {
        return Response.json({ error: 'Missing folderId' }, { status: 400 })
      }
      const folderSnapshot = await foldersRef.doc(folderId).get()
      if (!folderSnapshot.exists) {
        return Response.json({ error: 'Unknown folder' }, { status: 404 })
      }
      const parentId = (folderSnapshot.get('parentId') as string | null) ?? null
      // Capture the subtree BEFORE re-parenting shifts it.
      const assets = await subtreeAssets(folderId)
      const children = await foldersRef
        .where('parentId', '==', folderId)
        .get()
      const batch = firebaseAdmin.app().firestore().batch()
      for (const child of children.docs) {
        batch.update(child.ref, { parentId })
      }
      const direct = await mediaRef.where('folderId', '==', folderId).get()
      for (const asset of direct.docs) {
        batch.update(asset.ref, { folderId: parentId })
      }
      batch.delete(foldersRef.doc(folderId))
      await batch.commit()
      // Every asset that lived under the deleted segment moves up.
      for (const asset of assets) {
        await relocateAsset(await asset.ref.get())
      }
      return Response.json({ ok: true, moved: assets.length }, { status: 200 })
    }

    /**
     * The grid's move, bounded and resumable (AGL-1469).
     *
     * This used to be an unbounded serial loop with no try/catch. Moving 19
     * assets ran past the platform's function limit, so the invocation was
     * killed mid-loop: seven assets had already been copied to their new
     * prefix and deleted from the old one, the client got a gateway error
     * whose body would not parse as JSON, and its fallback string — "Move
     * failed" — reported a total failure over a partial rewrite of storage.
     *
     * `moveAssetsWithinBudget` owns the arithmetic and the reason the bound is
     * a clock rather than a count. What matters here is the ANSWER SHAPE: a
     * partial move is a 200 carrying the split, never a status the client can
     * only read as "nothing happened".
     *
     * On a failed asset the `folderId` write may already have landed while the
     * object stayed at its old prefix. That is deliberately left rather than
     * rolled back: `relocateAsset` derives both paths from stored state and
     * skips when they agree, so it is idempotent and a retry converges. The
     * asset's URL keeps working throughout, because it is the OLD url and the
     * old object is still there.
     */
    if (action === 'move-assets') {
      const requested = Array.isArray(body?.mediaIds)
        ? (body.mediaIds as unknown[]).map(String)
        : []
      const mediaIds = requested.slice(0, MAX_ASSETS_PER_OP)
      // Everything past the per-request ceiling. Returned rather than
      // dropped: the old code sliced at 100 and said nothing, so a selection
      // of 150 reported a clean "Moved 150 files" over 50 that never moved.
      const overflowIds = requested.slice(MAX_ASSETS_PER_OP)
      const folderId = body?.folderId ? String(body.folderId) : null
      if (!mediaIds.length) {
        return Response.json({ error: 'Missing mediaIds' }, { status: 400 })
      }
      const { movedIds, failedIds, remainingIds: unreached } =
        await moveAssetsWithinBudget({
          mediaIds,
          moveOne: async (mediaId) => {
            const snapshot = await mediaRef.doc(mediaId).get()
            // A document that is not there cannot be moved and cannot be
            // retried into existence — a failure, not a silent `continue`.
            if (!snapshot.exists) throw new Error('Unknown media')
            await snapshot.ref.set({ folderId }, { merge: true })
            await relocateAsset(await snapshot.ref.get())
          },
          onFailure: (mediaId, error) =>
            console.error('media move failed', mediaId, error),
        })
      const remainingIds = [...unreached, ...overflowIds]
      return Response.json(
        {
          ok: true,
          // `moved` stays the count it always was, so a caller written
          // against the old shape keeps reading the same field.
          moved: movedIds.length,
          movedIds,
          failedIds,
          remainingIds,
          done: remainingIds.length === 0,
        },
        { status: 200 },
      )
    }

    // Folder scope cascade (AGL-1045). Assets carry their OWN `visibleTo`
    // rather than inheriting a folder's at read time — the tree is five
    // levels deep, so inheritance would cost up to five gets per rule
    // evaluation (AGL-1042). Applying a folder's scope is therefore an
    // explicit, auditable WRITE over its subtree, which is what this does.
    //
    // Server-side because it is a bulk write over docs the client would
    // otherwise have to enumerate, and because the org-wide check belongs
    // next to the other privileged media operations.
    //
    // `set-sharing` (AGL-4047) is the one door for every sharing change in the
    // workspace library: one file from its drawer, a selection, or a folder and
    // what is inside it. It takes a choice, All sites, the sites chosen, or all
    // sites except some, because the marker that last one carries is the
    // server's alone (`media-sharing.ts`). `set-scope` is an older client's
    // spelling of the first two, read as the same choice so its write removes
    // a marker instead of leaving one behind.
    if (action === 'set-scope' || action === 'set-sharing') {
      const folderId = String(body?.folderId ?? '')
      const mediaIds = Array.isArray(body?.mediaIds)
        ? (body.mediaIds as unknown[]).map(String).filter((id) => id && !id.includes('/'))
        : null
      const preview = isFolderScopePreviewRequest(body)
      // A preview counts a folder and writes nothing, so it needs no choice:
      // the count does not depend on one.
      const choice = preview
        ? null
        : action === 'set-sharing'
          ? mediaSharingChoiceFrom(body?.choice)
          : mediaSharingChoiceFromScope(body?.visibleTo)
      if (
        (!folderId && !mediaIds?.length) ||
        folderId.includes('/') ||
        (action === 'set-scope' && !folderId) ||
        (!preview && !choice)
      ) {
        return Response.json(
          { error: 'Missing folderId or an unusable scope' },
          { status: 400 },
        )
      }
      if (mediaIds && mediaIds.length > MAX_ASSETS_PER_OP) {
        return Response.json(
          { error: `Share at most ${MAX_ASSETS_PER_OP} files at a time` },
          { status: 400 },
        )
      }
      // Only an org-wide member may set a scope — same rule the client-side
      // writes get from AGL-1042, enforced here because this route uses the
      // Admin SDK and never sees them.
      if (!scope.viewerOrgWide) {
        return Response.json(
          { error: 'Only members of the whole workspace can change sharing, not members who work on named sites' },
          { status: 403 },
        )
      }
      if (scope.collection !== 'orgs') {
        return Response.json(
          { error: 'A site library is private already' },
          { status: 400 },
        )
      }
      const firestore = firebaseAdmin.app().firestore()
      // One file, or a selection: the drawer and the toolbar's Shared with….
      // The client sends a long selection in slices, to show progress.
      if (!folderId && mediaIds && choice) {
        const answer = await writeMediaSharing({
          firestore,
          orgRef: scopeRef,
          refs: mediaIds.map((id) => mediaRef.doc(id)),
          choice,
        })
        if (!answer.ok) {
          return Response.json({ error: answer.problem }, { status: 400 })
        }
        return Response.json(
          {
            ok: true,
            written: answer.writtenIds.length,
            missingIds: answer.missingIds,
            visibleTo: answer.fields?.visibleTo ?? null,
            scopeExcept: answer.fields?.scopeExcept ?? null,
          },
          { status: 200 },
        )
      }
      const cascade = body?.cascade !== false
      const assets = cascade ? await subtreeAssets(folderId) : []
      // The prompt has to name the number BEFORE anything is written —
      // "also apply to the 47 files in this folder and its subfolders?" is
      // a different question from "also apply to the 3 files" (AGL-1045).
      // Counting is the same subtree walk, so it is the same action with
      // the writes skipped rather than a second endpoint that could drift.
      //
      // The SAME predicate the lockdown intent above is decided from
      // (AGL-1694) — the shape that skips the writes and the shape that is
      // called a read have to be one shape, or the declaration is a lie.
      if (preview || !choice) {
        return Response.json(
          { ok: true, preview: true, folders: 1, assets: assets.length },
          { status: 200 },
        )
      }
      const targets: FirebaseFirestore.DocumentReference[] = [
        foldersRef.doc(folderId),
        ...assets.map((asset) => asset.ref),
      ]
      // Resumable by cursor: the client may walk the subtree in slices to
      // show progress, and picks up where it stopped after an error or a
      // reload. The cursor is an INDEX into a re-derived list, not stored
      // server state — safe because the walk is deterministic (folder ids
      // then doc ids) and because the write is idempotent, so a re-run over
      // an already-scoped slice costs writes and changes nothing. An asset
      // uploaded mid-run can shift the tail; re-running the action is the
      // fix, which is why it stays idempotent.
      const { start, next, done } = scopeCascadeSlice({
        total: targets.length,
        chunkStart: body?.chunkStart,
        chunkSize: body?.chunkSize,
        batchLimit: FIRESTORE_BATCH_LIMIT,
      })
      const slice = targets.slice(start, next)
      // Read in the transaction that writes, with the workspace's sites, and
      // nothing written when the choice can't be (`writeMediaSharing`).
      const answer = await writeMediaSharing({ firestore, orgRef: scopeRef, refs: slice, choice })
      if (!answer.ok) {
        return Response.json({ error: answer.problem }, { status: 400 })
      }
      return Response.json(
        {
          ok: true,
          // `folders`/`assets` describe the whole operation, not the slice,
          // so a caller that ignores the cursor reads what it always did.
          folders: 1,
          assets: assets.length,
          total: targets.length,
          written: slice.length,
          next,
          done,
          visibleTo: answer.fields?.visibleTo ?? null,
          scopeExcept: answer.fields?.scopeExcept ?? null,
        },
        { status: 200 },
      )
    }

    /**
     * Turn a single asset private, or publish it again (AGL-1051).
     *
     * Server-side because it is the CDN's own gate: `private` decides
     * whether the unauthenticated route serves the bytes, and `cdnPath`
     * has to move with it — going private DELETES the field (that is what
     * keeps the asset out of pickers and page nodes), and going public
     * mints it back. A client-side write could set one without the other
     * and leave an asset that is flagged private and still publicly
     * fetchable at its old URL, which is worse than never having offered
     * the switch.
     *
     * Org-wide members only, matching `set-scope`. Turning an asset public
     * is a publish, and a collaborator scoped to one client site has no
     * standing to publish the agency's files.
     *
     * ## THE RAW URL, which `cdnPath` never reached (AGL-1881)
     *
     * Dropping `cdnPath` closes the path OUR code serves. It does nothing
     * to the other one. Every upload route also mints a Firebase download
     * token and stores the resulting
     * `firebasestorage.googleapis.com/…?alt=media&token=…` on the document's
     * `url`, and **no code of ours runs on that origin** — a lock cannot
     * refuse it, a cache cannot be evicted, and `private: true` is a flag it
     * has never heard of. So "Make private" moved a flag and left the URL
     * that had already been pasted into a brief, an email or a Slack thread
     * serving the bytes forever. A private setting that does not make the
     * thing private is a promise we publish on the confirmation dialog.
     *
     * The only lever that works there is the token itself, and it has
     * existed since AGL-1526. It is now wired here:
     *
     *  * **Going private ROTATES the token.** Every raw URL ever handed out
     *    for this object is dead at Google's edge from the moment the write
     *    lands — immediately, with no cache of ours in the path and nothing
     *    to revalidate. There is no grace period and none is wanted: the
     *    whole complaint is that the outstanding link kept working.
     *  * **`url` is DELETED with it,** because after a rotation the stored
     *    value is a dead link, and a dead link in a field the DAM renders
     *    from is a broken tile rather than an honest one. A private asset
     *    now shows its file-type placeholder in the library and is fetched
     *    through the signed, expiring link `POST /api/media/sign` mints —
     *    which is what the confirmation dialog has always promised.
     *  * **Publishing REBUILDS `url` from the token the object already
     *    carries** ({@link currentDownloadUrlForObject}), so Publish is not
     *    a one-way door for a workspace whose plan has no `mediaCdn` and
     *    for which `url` is the only delivery path. Nothing is minted and
     *    the rotation is not undone: the pre-private URLs stay dead.
     *
     * What it does NOT reach, stated because a takedown described as a
     * recall is a false assurance: bytes already delivered. A browser cache,
     * a downstream CDN, a scraper's disk. Rotation stops NEW fetches at the
     * origin, which is the strongest control available on a path we do not
     * serve, and it is not a recall.
     *
     * Fail-soft on the Storage call, and REPORTED. A Storage blip must not
     * become a "you cannot make this private" outage, so the Firestore write
     * lands either way — but the response says what actually happened, so
     * the console can state it instead of assuming it.
     */
    if (action === 'set-private') {
      const mediaId = String(body?.mediaId ?? '')
      const makePrivate = body?.private === true
      if (!mediaId) {
        return Response.json({ error: 'Missing mediaId' }, { status: 400 })
      }
      if (!scope.viewerOrgWide) {
        return Response.json(
          { error: 'Only members of the whole workspace can change this, not members who work on named sites' },
          { status: 403 },
        )
      }
      const snapshot = await mediaRef.doc(mediaId).get()
      if (!snapshot.exists || snapshot.get('deletedAt')) {
        return Response.json({ error: 'Unknown media' }, { status: 404 })
      }
      // A call recording is a person's voice and is never published: it was
      // let in without the music rights question on the condition that it
      // stay private.
      if (!makePrivate && snapshot.get('mediaPurpose') === 'callRecording') {
        return Response.json(
          { error: 'A call recording stays private, so it cannot be published.' },
          { status: 409 },
        )
      }
      /**
       * A file something still sells stays private (AGL-2814, AGL-2847;
       * asked rather than known since AGL-3080).
       *
       * Publishing hands the asset back its permanent CDN URL, and that URL
       * names the same asset as every signed link a buyer was ever given:
       * strip `exp` and `sig` off one and it would work for anyone, forever.
       * WHAT sells a file is not this route's knowledge — a product's two
       * paid-media fields, and the rule that a deleted product sells nothing,
       * belong to whatever sells things — so the plugins are asked.
       *
       * ⛔ A CHECK THAT DID NOT RUN IS NOT PERMISSION. `null` means every
       * guard ran and none objected, which is only true once the plugins'
       * console surfaces have been loaded — an unfilled registry answers
       * "nobody refuses" for a process that simply has not loaded commerce
       * yet (AGL-3025). So the load is awaited here and its failure refuses
       * the publish, exactly as an unreadable scan does.
       */
      if (!makePrivate) {
        let refusal: Awaited<
          ReturnType<typeof resolvePluginMediaPublishRefusal>
        >
        try {
          const { serverPluginLoader } = await import(
            '../../../../utils/server-plugin-loader'
          )
          await serverPluginLoader.ensureAll(['consoleApi'])
          refusal = await resolvePluginMediaPublishRefusal({
            base: scope.base,
            mediaId,
            bucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
          })
        } catch (error) {
          console.error('[media] publish guards failed to load', error)
          refusal = {
            reason:
              'We could not check everything that might be using this file, ' +
              'so it stays private. Try again in a moment.',
            blockers: [],
            complete: false,
          }
        }
        if (refusal) {
          return Response.json(
            {
              error: refusal.reason,
              // The wire name the media library already reads. Every blocker
              // today is a product; the shape is the plugin's word for the
              // thing, and renaming the key would be a client change for
              // nothing.
              products: refusal.blockers.map((blocker) => ({
                hostId: blocker.hostId,
                productId: blocker.refId,
                productName: blocker.label,
              })),
            },
            { status: 409 },
          )
        }
      }
      // Resolved through `mediaObjectPath`, never off the raw field: the
      // recorded key is client data handed to `bucket.file()` on the Admin
      // SDK, which the Storage rules do not constrain (AGL-1881).
      const objectPath = mediaObjectPath(snapshot, scope.base)
      const rotation = makePrivate
        ? await rotateDownloadTokenForObject({
            storagePath: objectPath,
            // Named at the call site, like the quarantine route: the admin
            // app carries no default bucket, so a caller that forgets is a
            // silent no-op rather than an error.
            bucket: firebaseAdmin
              .app()
              .storage()
              .bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET),
          })
        : { rotated: false, reason: 'skipped' as const }
      // Publishing: put back a WORKING `url` from the token the object still
      // carries, so a plan without `mediaCdn` is not left with no delivery
      // path at all. Nothing is minted; the pre-private URLs stay dead.
      const republishedUrl = makePrivate
        ? null
        : await currentDownloadUrlForObject({
            storagePath: objectPath,
            bucket: firebaseAdmin
              .app()
              .storage()
              .bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET),
          })
      await snapshot.ref.set(
        {
          private: makePrivate,
          // Shared with upload and replace — publishing must not hand out a
          // CDN path the plan doesn't include, which this branch used to do.
          cdnPath: mediaCdnPathUpdate({
            billing: scope.billing,
            cdnScope: scope.cdnScope,
            mediaId,
            isPrivate: makePrivate,
          }),
          // The raw URL moves with the flag, in both directions. Deleted on
          // going private because the token behind it has just been rotated
          // and the value is now a dead link; restored on publishing when
          // the object has a token to rebuild it from.
          ...(makePrivate
            ? { url: firebaseAdmin.firestore.FieldValue.delete() }
            : republishedUrl
              ? { url: republishedUrl }
              : {}),
          updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      // Anything already embedding this asset keeps its stored URL, which
      // now 404s — the same trade as deleting an asset, and the reason the
      // picker refuses private assets in the first place.
      return Response.json(
        {
          ok: true,
          private: makePrivate,
          // Said, not assumed. The Storage call fails soft so the flag still
          // lands, and the console tells the operator which of the two
          // happened rather than reporting a revocation that did not run.
          rawUrlRevoked: rotation.rotated,
          rawUrlRevocation: rotation.reason,
          // The question the console actually needs answered, decided once
          // here rather than by each caller re-deriving it from `reason`.
          // `no-token` is the common and CORRECT benign case — the object
          // never had a raw URL, so there is none left live — and reporting
          // it as a failed revocation would alarm someone about nothing.
          // Anything else (`error`, `not-configured`, `no-path`) means we do
          // not know that the public URL is dead, and must not say it is.
          rawUrlCleared:
            !makePrivate ||
            rotation.reason === 'rotated' ||
            rotation.reason === 'no-token',
        },
        { status: 200 },
      )
    }

    if (action === 'create-folder') {
      const name = normalizeFolderName(String(body?.name ?? ''))
      const rawParent = body?.parentId
      const parentId = typeof rawParent === 'string' && rawParent ? rawParent : null
      if (!name) return Response.json({ error: 'Name the folder (up to 60 characters)' }, { status: 400 })
      const siblings = await foldersRef.limit(500).get()
      const folders = siblings.docs.map((docSnapshot) => ({ $id: docSnapshot.id, ...docSnapshot.data() })) as any[]
      const foldersById = Object.fromEntries(folders.map((folder) => [folder.$id, folder]))
      if (parentId && !foldersById[parentId]) {
        return Response.json({ error: 'Unknown parent folder' }, { status: 404 })
      }
      if (isSiblingNameTaken(name, parentId, folders)) {
        return Response.json({ error: 'A folder with that name already exists here' }, { status: 409 })
      }
      if ((parentId ? folderDepth(parentId, foldersById) : 0) + 1 > MEDIA_FOLDER_MAX_DEPTH) {
        return Response.json({ error: `Folders can nest at most ${MEDIA_FOLDER_MAX_DEPTH} levels` }, { status: 400 })
      }
      const forHostId = typeof body?.forHostId === 'string' && body.forHostId ? body.forHostId : null
      const ref = foldersRef.doc(createResourceUid())
      await ref.set(
        newMediaFolderDoc({
          name,
          parentId,
          createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          visibleTo:
            scope.collection === 'orgs'
              ? defaultScopeForNewResource({
                  defaultResourceScope: defaultMediaScopeOf(scope.billing as Parameters<typeof defaultMediaScopeOf>[0]),
                  hostId: forHostId,
                })
              : undefined,
        } as Parameters<typeof newMediaFolderDoc>[0]),
      )
      return Response.json({ ok: true, folderId: ref.id }, { status: 200 })
    }

    if (action === 'ensure-folder-path') {
      const rawPath: unknown[] = Array.isArray(body?.path) ? body.path : []
      const path = rawPath.map((name) => normalizeFolderName(String(name ?? '')))
      if (!path.length || path.length > MEDIA_FOLDER_MAX_DEPTH || path.some((name) => !name)) {
        return Response.json({ error: 'Name each folder (up to 60 characters)' }, { status: 400 })
      }
      const existing = await foldersRef.limit(500).get()
      const folders = existing.docs.map((docSnapshot) => ({ $id: docSnapshot.id, ...docSnapshot.data() })) as any[]
      const resolved = resolveMediaFolderPath(path, folders)
      let parentId = resolved.parentId
      const forHostId = typeof body?.forHostId === 'string' && body.forHostId ? body.forHostId : null
      // Each missing level in turn, under the one before it. Two uploads
      // racing here can each make the folder; the second is a duplicate a
      // person can merge, never a lost file.
      for (const name of resolved.missing) {
        const ref = foldersRef.doc(createResourceUid())
        await ref.set(
          newMediaFolderDoc({
            name,
            parentId,
            createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
            visibleTo:
              scope.collection === 'orgs'
                ? defaultScopeForNewResource({
                    defaultResourceScope: defaultMediaScopeOf(scope.billing as Parameters<typeof defaultMediaScopeOf>[0]),
                    hostId: forHostId,
                  })
                : undefined,
          } as Parameters<typeof newMediaFolderDoc>[0]),
        )
        parentId = ref.id
      }
      return Response.json({ ok: true, folderId: parentId }, { status: 200 })
    }

    if (action === 'update-details') {
      const mediaId = String(body?.mediaId ?? '')
      if (!mediaId) return Response.json({ error: 'Missing mediaId' }, { status: 400 })
      const snapshot = await mediaRef.doc(mediaId).get()
      if (!snapshot.exists || snapshot.get('deletedAt')) {
        return Response.json({ error: 'Unknown media' }, { status: 404 })
      }
      // A scoped member edits only what their scope reads, as the rules hold it.
      if (scope.collection === 'orgs' && !scopeAllows(scope, snapshot.get('visibleTo'))) {
        return Response.json({ error: 'Unknown media' }, { status: 404 })
      }
      const current = snapshot.data() ?? {}
      const fileName =
        typeof body?.fileName === 'string' && body.fileName.trim()
          ? body.fileName.trim().slice(0, 200)
          : String(current['fileName'] ?? '')
      const alt =
        typeof body?.alt === 'string' ? body.alt.trim().slice(0, MEDIA_ALT_MAX_LENGTH) : String(current['alt'] ?? '')
      const description =
        typeof body?.description === 'string' ? body.description.trim() : String(current['description'] ?? '')
      const tags = Array.isArray(body?.tags) || typeof body?.tags === 'string'
        ? normalizeMediaTags(body.tags as string | string[])
        : ((current['tags'] ?? []) as string[])
      await snapshot.ref.update({
        fileName,
        alt,
        description,
        tags,
        ...mediaFilterKeys({ ...current, fileName, alt }),
        updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      })
      return Response.json({ ok: true }, { status: 200 })
    }

    if (action === 'custom-metadata') {
      const mediaId = String(body?.mediaId ?? '')
      if (!mediaId) {
        return Response.json({ error: 'Missing mediaId' }, { status: 400 })
      }
      const clean = sanitizeCustomMetadata(body?.customMetadata)
      const snapshot = await mediaRef.doc(mediaId).get()
      if (!snapshot.exists) {
        return Response.json({ error: 'Unknown media' }, { status: 404 })
      }
      // Mirror onto the Storage object's customMetadata, preserving the
      // download token. `setMetadata` PATCHes the custom map, so a dropped
      // field has to be sent as `null` to leave it (AGL-3331).
      const path = mediaObjectPath(snapshot, scope.base)
      const file = bucket.file(path)
      const [exists] = await file.exists()
      if (exists) {
        const [metadata] = await file.getMetadata()
        const token = (metadata?.metadata as any)?.firebaseStorageDownloadTokens
        await file.setMetadata({
          metadata: customMetadataStorageMap({
            previous: snapshot.get('customMetadata'),
            next: clean,
            token,
          }),
        })
      }
      // `update`, not `set(…, { merge: true })` (AGL-3331). A merge set
      // merges INTO the map — a key it is not sent survives — so a removed
      // or renamed field came back the next time the drawer opened. An
      // update replaces the field whole, which is what "save these pairs"
      // means; the document is known to exist from the read above.
      //
      // The search keys are re-derived with the new pairs, so a file is
      // found by what its custom fields now say and not by what they said.
      await snapshot.ref.update({
        customMetadata: clean,
        nameTokens: mediaFilterKeys({ ...snapshot.data(), customMetadata: clean }).nameTokens,
        updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      })
      return Response.json({ ok: true, customMetadata: clean }, { status: 200 })
    }

    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch (error: any) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    if (error instanceof FolderTooLargeError) {
      return Response.json({ error: error.message }, { status: 422 })
    }
    console.error('media folder operation failed', error)
    // Fixed copy. A message thrown in here belongs to Firestore, Storage or
    // the verifier, and would hand the caller our internals verbatim.
    return Response.json({ error: 'Folder operation failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
/**
 * Every action here relocates real Storage objects — a rename or a folder
 * delete walks the whole subtree, and a move copies each asset AND each of its
 * CDN variants. This route had no declared duration and therefore ran at the
 * account default, which a 19-asset move outran (AGL-1469). Sixty seconds is
 * what the other long-running routes in this app declare; it is headroom for
 * `MOVE_BUDGET_MS`, not a substitute for it — an unbounded loop is not made
 * finishable by a bigger ceiling, only by yielding.
 */
export const maxDuration = 60
export { handler as POST }
