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

import {
  checkEntitlement,
  createResourceUid,
  defaultMediaScopeOf,
  defaultScopeForNewResource,
  inspectUploadBytes,
  pluginRequestFromWeb,
  readImageDimensions,
} from '@aglyn/aglyn/server'
import {
  isSvgUploadType,
  sanitizeSvgBuffer,
} from '@aglyn/aglyn/app-utils/sanitize-svg'
import { mediaFilterKeys } from '@aglyn/aglyn/app-utils/media-metadata'
import {
  mediaStorageGate,
  scopeBillsStorageOverage,
} from '../../../../utils/storage-overage'
import { resolveOrgMediaBand } from '../../../../utils/server/media-storage-band'
import { resolveUploadSite } from '../../../../utils/server/media-upload-site'
import { scheduleMediaDeliveryCopies } from '../../../../utils/server/media-delivery-copies'
import { videoUploadFields } from '../../../../utils/server/media-video-fields'
import { embeddedMetadataAtIngress } from '../../../../utils/server/media-embedded'
import { uploadCompresses } from '../../../../utils/server/media-compression'
import { videoUploadPausedRefusal } from '../../../../utils/server/video-uploads'
import {
  deleteMediaWithTombstone,
  emailUnverifiedResponse,
  firebaseAdmin,
  generateMediaVariants,
  mediaOriginalWantsDisplayCopy,
  mediaVariantDocFields,
  isImpersonationSession,
  optimizeMediaOriginal,
  quarantinedUploadedOriginalRefusal,
  quarantinedUploadRefusal,
} from '@aglyn/tenant-data-admin'
import { createHash, randomUUID } from 'crypto'
import {
  folderStoragePath,
  mediaObjectPath,
  resolveMediaScope,
  mediaCdnPathCreateField,
} from '../../../../utils/server/media-scope'

import {
  directUploadMaxBytes,
  isAllowedUploadType,
  isImageUploadType,
  normalizeUploadContentType,
  requiresFileUploadEntitlement,
  UPLOAD_TYPES_MESSAGE,
} from '../../../../utils/media-upload-limits'
import {
  AUDIO_RIGHTS_FIELD,
  MEDIA_UPLOAD_PURPOSE_FIELD,
  audioRightsRefusal,
  audioRightsVerdict,
} from '../../../../utils/media-audio-rights'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

// Base64 JSON payloads (AGL-162 caps). NOTE (AGL-1317): on Vercel the
// platform rejects request bodies over 4.5MB with a 413 before this
// handler runs, so the direct path's real ceiling is ~3.3MB of raw file —
// the client sends anything larger through /api/media/upload-url.

/**
 * Authenticated media upload/delete (AGL-85): Storage rules deny client
 * writes entirely, so every mutation passes this route's checks — Firebase
 * ID token, host or org membership (org DAM parity), allowed content
 * types, and the server-enforced storage quota. Files land under the
 * scope's media prefix inside their REAL folder path
 * (`{base}/media/{folder…}/{mediaId}`) with a download-token URL; the
 * Firestore metadata mirror and bytes counter are written here too.
 */
async function handler(request: Request): Promise<Response> {
  const { method, query, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST' && method !== 'DELETE') {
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
    // hands the 423 refusal back as `error.response`. This is an INGRESS
    // route, so it also passes the UPLOADS feature gate (AGL-1510).
    const { scope, error } = await resolveMediaScope(body, query, decoded.uid, {
      staff: decoded['staff'] === true,
      feature: 'uploads',
    })
    if (!scope) {
      return (
        error?.response ??
        Response.json({ error: error?.message ?? 'Bad request' }, { status: error?.status ?? 400 })
      )
    }
    const scopeRef = scope.scopeRef
    const bucket = firebaseAdmin
      .app()
      .storage()
      .bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET)

    if (method === 'DELETE') {
      const mediaId = String(body?.mediaId ?? '')
      if (!mediaId) return Response.json({ error: 'Missing mediaId' }, { status: 400 })
      const mediaSnapshot = await scopeRef
        .collection('media')
        .doc(mediaId)
        .get()
      const objectPath = mediaObjectPath(mediaSnapshot, scope.base)
      // Reversible now (AGL-1467). This branch used to `mediaRef.delete()` and
      // decrement the counters inline, which destroyed the only thing that
      // could address the bytes GCS keeps for seven days — the id, the file
      // name, the folder, the tags, the alt text, the scope tokens, `cdnPath`
      // and `variants` all went with the document, and `File.restore()` needs
      // a generation number nobody had captured. `deleteMediaWithTombstone`
      // reads the generations FIRST, then commits the tombstone, the document
      // delete and both counter decrements together. Object and variant
      // deletes still happen, and are still best-effort.
      const result = await deleteMediaWithTombstone({
        scopeRef,
        bucket,
        mediaId,
        objectPath,
        uid: decoded.uid,
      })
      // `deleted: true` unconditionally, as before: an already-absent document
      // is a delete that has already happened, and reporting it as a failure
      // makes a retry look broken. `restorable` is what the snackbar keys its
      // Undo action on — absent when there is nothing to restore.
      return Response.json(
        { deleted: true, restorable: Boolean(result.tombstone) },
        { status: 200 },
      )
    }

    const fileName = String(body?.fileName ?? 'upload').slice(0, 200)
    const contentType = normalizeUploadContentType(
      String(body?.contentType ?? ''),
      String(body?.fileName ?? ''),
    )
    const data = String(body?.data ?? '')
    // Destination folder (AGL-172): uploads land in the library's open
    // folder. Id only — existence is the client's concern; a stale id
    // just files the asset at root in the UI.
    const folderId =
      typeof body?.folderId === 'string' && body.folderId
        ? String(body.folderId).slice(0, 64)
        : null
    // Media-type allowlist (AGL-162): images for everyone; video, PDF, ZIP
    // and documents by tier (videoMedia flag; dark-launch workspaces
    // uncapped as usual). This route no longer keeps its own copy of the
    // list (AGL-1465) — `UPLOAD_TYPES` is the single source the library's
    // `accept`, the client pre-check and both routes all derive from, so a
    // drop the UI accepted can no longer 415 here.
    //
    // Zips (AGL-1317, brand kits) and documents (AGL-1465) are stored as
    // plain objects — never extracted, parsed or rendered. Macro-enabled
    // Office formats (.docm/.xlsm/.pptm) are deliberately NOT on the list.
    const isImage = isImageUploadType(contentType)
    if (!isAllowedUploadType(contentType)) {
      return Response.json({ error: UPLOAD_TYPES_MESSAGE }, { status: 415 })
    }
    // Audio needs the uploader's rights confirmation (AGL-3716), asked before
    // the body is decoded like the video pause below.
    const rights = audioRightsVerdict({
      contentType,
      confirmed: body?.[AUDIO_RIGHTS_FIELD],
      purpose: body?.[MEDIA_UPLOAD_PURPOSE_FIELD],
      isPrivate: body?.['private'],
      uid: decoded.uid,
    })
    if (rights.refusal) return audioRightsRefusal(rights.refusal)
    // Video ingress is behind a release flag (AGL-2830). Asked before the body
    // is decoded, so a refused video costs no inspection, digest, deny-list
    // read or quota read.
    {
      const refusal = await videoUploadPausedRefusal({
        contentType,
        orgId: scope.orgId,
      })
      if (refusal) return refusal
    }
    // The site the upload was made from, which the org's Default sharing can
    // narrow the new asset to. A client claim, so it is checked before the
    // body is even decoded — see `resolveUploadSite`.
    const uploadSite = await resolveUploadSite(scope, body)
    if ('error' in uploadSite) {
      return Response.json(
        { error: uploadSite.error.message },
        { status: uploadSite.error.status },
      )
    }
    const uploaded = Buffer.from(data, 'base64')
    /**
     * STRUCTURAL inspection (AGL-1475) — the check the allowlist above cannot
     * make.
     *
     * `isAllowedUploadType` gates on the content type, and the content type is
     * a string the caller chooses. Nothing anywhere in media ingress ever
     * looked at the bytes to see whether they agreed with it, so a Windows
     * executable named `invoice.pdf` and labelled `application/pdf` passed
     * every gate on this route, was hashed, given a CDN path, and served from
     * a customer's own domain to whoever clicked the link. That is the
     * Sept-1 risk in one sentence, and it is what this refuses.
     *
     * **It is a structure check and not an antivirus scan** — see
     * `upload-inspection.ts` for exactly which questions it can and cannot
     * answer. Do not let a summary of this comment turn into a claim of
     * malware scanning; the docs said that once already and it was never true.
     *
     * Ordered FIRST, ahead of even the quarantine deny list, because it is
     * pure: refusing here costs no Firestore read, no Storage call and no
     * counter lookup. On the RAW bytes rather than the sanitized ones, since
     * the question is what the caller actually sent.
     */
    {
      const refusal = inspectUploadBytes({
        bytes: uploaded,
        contentType,
        fileName,
      })
      if (refusal) {
        return Response.json(
          { error: refusal.message, code: refusal.code },
          { status: 415 },
        )
      }
    }
    // SVG sanitization (AGL-1474). An SVG is a document: `image/*` accepts it,
    // it is stored under the type the client declared, and the CDN serves it
    // inline from this origin — so an embedded `<script>` ran on
    // `app.aglyn.com` for anyone with editor rights. The CDN's own CSP is the
    // containment; stripping the payload here is what keeps the stored
    // artifact clean. A clean SVG comes back as the identical buffer, so the
    // hash, the size and the counter are untouched for every honest upload.
    const svg = isSvgUploadType(contentType) ? sanitizeSvgBuffer(uploaded) : null
    // Non-undefined for every allowed type, which the gate above established.
    const maxBytes = directUploadMaxBytes(contentType) as number
    // Measured on what was SENT: sanitizing only ever shrinks, and an
    // oversized upload must be refused for its real weight.
    if (!uploaded.length || uploaded.length > maxBytes) {
      return Response.json({
        error: `File is empty or too large (${Math.round(maxBytes / 1024 / 1024)}MB max)`,
      }, { status: 413 })
    }
    // The stored original is the optimized file (`optimizeMediaOriginal`):
    // a JPEG, PNG or WebP upright, within the delivery edge and re-encoded,
    // when that is smaller. Everything from here on — the digest, the
    // quarantine key, the quota gate, the counter, the document — is about
    // the bytes actually stored. Any other type comes back unchanged.
    // Unless compression is off for this upload (AGL-4259): the workspace
    // setting, or `optimize: false` from a caller allowed to ask for it.
    const original = await optimizeMediaOriginal({
      buffer: svg ? svg.buffer : uploaded,
      contentType,
      enabled: await uploadCompresses(scope, body?.['optimize']),
    })
    const buffer = original.buffer

    // Hashed ONCE, stored twice (AGL-1614). `contentHash` keeps its historic
    // 16-hex truncation because it is the ETag and the immutable URL's path
    // segment — widening it would change live cache validators and 404 every
    // pre-AGL-829 3-segment embed. `contentSha256` is the same digest at full
    // width, and it is what asset quarantine keys on: 64 truncated bits from
    // one of two algorithms is a fine cache validator and a poor security
    // key.
    //
    // Computed HERE rather than after the object is saved (AGL-1613) because
    // the digest is now a gate and not only a field. Over the sanitized
    // buffer, so the key matches the bytes that would actually be served.
    const contentSha256 = createHash('sha256')
      .update(new Uint8Array(buffer))
      .digest('hex')
    const contentHash = contentSha256.slice(0, 16)
    // Asset quarantine, at INGESTION (AGL-1613). AGL-1512 keys the deny list
    // by digest so that re-uploading the same bytes stays quarantined, and
    // enforced it at delivery only — so a customer whose file was taken down
    // could re-upload it, be billed for it, and watch it 410 with nothing to
    // explain why. Refused before the Storage write, before the media
    // document, and before `counters/media` moves.
    //
    // Digests only: this route is about to MINT a media id, so the per-asset
    // fallback key cannot match anything and passing it would only widen the
    // lookup for no reason.
    //
    // Ordered ahead of the entitlement and quota gates deliberately. "These
    // bytes are not accepted here" does not depend on the plan or on how much
    // room is left, and refusing first also means a refused upload never
    // reads `counters/media` at all.
    {
      const refusal =
        (await quarantinedUploadRefusal({
          contentSha256,
          contentHash,
        })) ?? (await quarantinedUploadedOriginalRefusal(original))
      if (refusal) return refusal
    }

    // Quota/entitlements ride the owning org's doc (AGL-238).
    const org = scope.billing
    // Everything that is not an image rides `videoMedia` — AGL-162's
    // "video & file uploads" gate, which documents join (AGL-1465).
    if (
      requiresFileUploadEntitlement(contentType) &&
      !checkEntitlement(org, 'videoMedia')
    ) {
      return Response.json({
        error: 'Video and file uploads require a Pro plan',
      }, { status: 403 })
    }
    {
      // Storage quota applies to every org; a plan-less org resolves as
      // `free` (250 MB cap), not unmetered.
      // ONE org-wide band across every media scope (AGL-2075). The counter
      // used to be read per scope and checked against `storagePerHostMb`,
      // which handed the org library a second full band of its own — a free
      // org's real ceiling was 250 MB + 250 MB against a published 250 MB.
      // The pool is what `meteredIncludedAllowance` and the usage alert
      // already measure, so ingress now refuses at the band the invoice bills
      // past.
      const band = await resolveOrgMediaBand({
        firestore: scopeRef.firestore,
        orgId: scope.orgId,
        org: org as any,
        currentHostId: scope.collection === 'hosts' ? scope.scopeId : null,
      })
      const usedMb = (band.usedBytes + buffer.length) / (1024 * 1024)
      const gate = mediaStorageGate({
        org: org as any,
        usedMb,
        allowanceMb: band.allowanceMb,
        billsOverage: scopeBillsStorageOverage(scope.collection),
      })
      if (!gate.allowed) {
        return Response.json(
          {
            error: gate.error ?? `Storage limit reached (${gate.limitMb} MB)`,
            code: gate.code,
            projectedOverageUsd: gate.projectedOverageUsd,
            monthlyCapUsd: gate.monthlyCapUsd,
          },
          { status: gate.status },
        )
      }
    }

    const mediaId = createResourceUid()
    // A private asset (AGL-1051) carries no download token, so no raw URL to
    // its bytes exists; it is reached only through a signed link.
    const privateUpload = body?.['private'] === true
    const token = randomUUID()
    // Real folders (org DAM work): the object lives INSIDE its folder's
    // Storage prefix, so the bucket tree mirrors the library tree.
    const folderPath = await folderStoragePath(scopeRef, folderId)
    const objectPath =
      `${scope.base}/media/` + (folderPath ? `${folderPath}/` : '') + mediaId
    const file = bucket.file(objectPath)
    await file.save(buffer, {
      contentType,
      metadata: {
        // Immutable is safe: the CDN path embeds the content hash, and
        // raw download URLs embed the token — both change with content.
        cacheControl: 'public, max-age=31536000, immutable',
        ...(privateUpload ? {} : { metadata: { firebaseStorageDownloadTokens: token } }),
      },
    })
    const url = privateUpload
      ? null
      : `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/` +
        `${encodeURIComponent(objectPath)}` +
        `?alt=media&token=${token}`

    // Auto-captured metadata (AGL-173): image dimensions from the file
    // header (best-effort, never a gate) and the uploader's uid.
    const dimensions = isImage
      ? readImageDimensions(new Uint8Array(buffer))
      : null

    // CDN delivery (AGL-175): content-hashed immutable path plus WebP
    // variants for images. Variant bytes are deliberately EXCLUDED from
    // the storage counter — they're derived artifacts the platform can
    // regenerate, so hosts aren't billed for them.
    // `contentHash` / `contentSha256` are computed above, before the
    // quarantine gate (AGL-1613) — the digest is a gate now, not just a field.
    // Paid gate (AGL-175 pricing): free workspaces serve raw storage URLs.
    // A plan-less org resolves as `free` (no CDN); overrides can still grant
    // it. `mediaCdn` is a Starter+ entitlement.
    // A private asset (AGL-1051) gets NO `cdnPath` — the field is what the
    // pickers and page nodes reference, so withholding it is what keeps a
    // private asset out of published content in the first place. Its bytes
    // are reachable only through a signed URL minted per view.
    const isPrivateUpload = body?.['private'] === true
    const cdnAllowed = checkEntitlement(org, 'mediaCdn') && !isPrivateUpload
    // Variants are still an optimization — this never fails the upload for
    // them. What changed (AGL-1468) is that a failure is now WRITTEN DOWN.
    // The previous shape reported into a serverless log with about an hour of
    // retention, so a three-week total outage left 174 assets with empty
    // `variants` and no evidence of why. `variantsError` on the document and
    // `variantFailures` on the counter make the next one a query.
    //
    // The display copy rides the same call (AGL-3486): what the bare URL
    // serves for an original that is oversized, carries a GPS position, or
    // leans on an EXIF orientation. An original optimized above is already
    // none of those, so it gets none.
    const variantOutcome = cdnAllowed
      ? await generateMediaVariants({
          buffer,
          contentType,
          sourceWidth: dimensions?.width,
          objectPath,
          display: mediaOriginalWantsDisplayCopy(original.optimizedFrom),
          saveVariant: (path, bytes, type) =>
            bucket.file(path).save(bytes, {
              contentType: type,
              metadata: {
                cacheControl: 'public, max-age=31536000, immutable',
              },
            }),
        })
      : null
    const variantsError = variantOutcome?.error

    // The video half (AGL-2742). This route DOES hold the bytes — but
    // holding them buys nothing here, because the missing capability is a
    // decoder, not a download: `sharp` reads pictures and there is no ffmpeg
    // in this runtime. So the metadata and the poster frame come from the
    // uploader's browser on both routes, through one shared function, rather
    // than one route growing a private half-implementation of the other's.
    const videoFields = await videoUploadFields({
      contentType,
      video: body?.['video'],
      poster: body?.['poster'],
      probeReason: body?.['posterError'],
      objectPath,
      cdnAllowed,
      saveVariant: (path, bytes) =>
        bucket.file(path).save(bytes, {
          contentType: 'image/webp',
          metadata: { cacheControl: 'public, max-age=31536000, immutable' },
        }),
    })

    // What the file carries inside itself (AGL-3331) — its caption, credit,
    // camera, a PDF's title. Read here because this route already holds the
    // bytes; best-effort and time-boxed, and an asset it skips is read the
    // first time its Details drawer opens. Read from the STORED bytes, which
    // for an optimized original still hold every editable detail but GPS.
    const embeddedMetadata = await embeddedMetadataAtIngress({
      contentType,
      bytes: new Uint8Array(buffer),
      contentSha256,
    })

    await scopeRef.collection('media').doc(mediaId).set({
      fileName,
      contentType,
      sizeBytes: buffer.length,
      ...(url ? { url } : {}),
      storagePath: objectPath,
      folderId,
      // What the library filters and searches by (AGL-3327) — a query cannot
      // find a document that lacks the field it asks about.
      ...mediaFilterKeys({
        fileName,
        contentType,
        ...(dimensions ?? {}),
        video: videoFields['video'],
        // The details read above join the search (AGL-3339).
        embeddedMetadata,
        contentSha256,
      }),
      ...(dimensions ?? {}),
      // AGL-2742 — `video`, `poster`, `posterError`, or no keys at all for a
      // non-video. See the signed route for the same spread and the same
      // reason.
      ...videoFields,
      uploadedBy: decoded.uid,
      // Who confirmed an audio file's rights, and when (AGL-3716).
      ...rights.fields,
      // What was uploaded, when the stored file is the optimized one.
      ...(original.optimizedFrom ? { optimizedFrom: original.optimizedFrom } : {}),
      contentHash,
      contentSha256,
      // `variants`, the encoder generation that made them and the display
      // copy (AGL-3486). Without the CDN there is no generation to record, so
      // an asset that gains a CDN path later is regenerated on its first view.
      ...(variantOutcome
        ? mediaVariantDocFields(variantOutcome)
        : { variants: [] as number[] }),
      // Only when something actually went wrong. An asset with nothing to
      // generate — an SVG, or a source already narrower than 320px — is the
      // common case and must not carry a fault marker, or the marker stops
      // meaning anything.
      ...(variantsError ? { variantsError } : {}),
      // Written down, not merely logged (AGL-1474). An SVG that arrived
      // carrying script is the one upload anybody will want to find later,
      // and a serverless log keeps it for about an hour — same reasoning as
      // `variantsError` above. Absent on every clean asset.
      ...(svg?.changed ? { svgSanitized: svg.removed } : {}),
      // AGL-3331 — absent when the format has no reader or the read gave up.
      ...(embeddedMetadata ? { embeddedMetadata } : {}),
      // The org's Default sharing (AGL-1048) applied to the site the upload
      // was made from, which is All sites when the org chose that or when no
      // site was on screen. Stamping it on every new asset is what makes the
      // scoped reads work at all: `array-contains-any` matches nothing on a
      // doc lacking the field.
      ...(scope.collection === 'orgs'
        ? {
            visibleTo: defaultScopeForNewResource({
              defaultResourceScope: defaultMediaScopeOf(
                scope.billing as Parameters<typeof defaultMediaScopeOf>[0],
              ),
              hostId: uploadSite.hostId,
            }),
          }
        : {}),
      // Stable, mediaId-keyed CDN URL (AGL-829): no content hash, so it
      // survives replace and folder moves — references never break. The
      // path/no-path rule is shared with replace and set-private.
      ...mediaCdnPathCreateField({
        billing: org,
        cdnScope: scope.cdnScope,
        mediaId,
        isPrivate: isPrivateUpload,
      }),
      ...(isPrivateUpload ? { private: true } : {}),
      createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
    })
    await scopeRef
      .collection('counters')
      .doc('media')
      .set(
        {
          bytes: firebaseAdmin.firestore.FieldValue.increment(buffer.length),
          count: firebaseAdmin.firestore.FieldValue.increment(1),
          // Rides the write that was already happening, so the visibility
          // costs zero extra Firestore operations. A monotonic count next to
          // `count` is the cheapest possible answer to "is this broken for
          // everyone, or was that one asset unlucky?"
          ...(variantsError
            ? {
                variantFailures:
                  firebaseAdmin.firestore.FieldValue.increment(1),
              }
            : {}),
        },
        { merge: true },
      )
    // A video goes to the delivery provider after the response, when one is
    // configured and its release flag is on for the org (AGL-2824).
    scheduleMediaDeliveryCopies({ scope, mediaId, contentType })

    return Response.json({ mediaId, url }, { status: 200 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Upload failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST, handler as DELETE }
