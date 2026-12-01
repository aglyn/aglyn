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
  UPLOAD_INSPECTION_HEAD_BYTES,
  UPLOAD_INSPECTION_TAIL_BYTES,
  uploadInspectionNeedsTail,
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
import {
  embeddedMetadataAtIngress,
  storageObjectReader,
} from '../../../../utils/server/media-embedded'
import { videoUploadPausedRefusal } from '../../../../utils/server/video-uploads'
import { uploadCompresses } from '../../../../utils/server/media-compression'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  generateMediaVariants,
  generateStoredMediaVariants,
  mediaOriginalWantsDisplayCopy,
  mediaVariantDocFields,
  isImpersonationSession,
  MEDIA_STRONG_DIGEST_MAX_BYTES,
  optimizeStoredMediaOriginal,
  quarantinedUploadedOriginalRefusal,
  quarantinedUploadRefusal,
  storedObjectSha256,
} from '@aglyn/tenant-data-admin'
import {
  folderStoragePath,
  mediaCdnPathCreateField,
  resolveMediaScope,
} from '../../../../utils/server/media-scope'
import { createHash, randomUUID } from 'crypto'

import {
  isImageUploadType,
  normalizeUploadContentType,
  requiresFileUploadEntitlement,
  signedUploadMaxBytes,
  SIGNED_UPLOAD_TYPES_MESSAGE,
  storageContentHash,
} from '../../../../utils/media-upload-limits'
import {
  AUDIO_RIGHTS_FIELD,
  MEDIA_UPLOAD_PURPOSE_FIELD,
  audioRightsRefusal,
  audioRightsVerdict,
} from '../../../../utils/media-audio-rights'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

const SIGNED_URL_TTL_MS = 15 * 60 * 1000

/**
 * How much of the object is enough to read pixel dimensions from (AGL-1476).
 *
 * `readImageDimensions` parses a PNG's IHDR, a GIF's screen descriptor and a
 * JPEG's SOF segment — all header structures. 256 KB is generous for the last
 * of those (a JPEG carrying a large ICC profile or EXIF thumbnail pushes SOF
 * back) and still nothing next to the 15 MB the object may be. A truncated
 * read returns `null`, which the caller already treats as "unknown width" —
 * it degrades to generating every width, never to skipping the asset.
 *
 * The range exists so a FREE org and an already-narrow image never pay for a
 * full download: neither of them is going to produce a variant, and reading
 * three numbers should not cost 15 MB of egress.
 */
const IMAGE_HEADER_PROBE_BYTES = 256 * 1024

/**
 * Large uploads via signed URLs (AGL-167, extended by AGL-1317): the
 * base64-JSON direct route hits Vercel's 4.5MB request-body platform cap
 * at ~3.3MB of raw file, so large video — and now PDFs and brand-kit
 * zips — go direct-to-storage. POST mints a v4 signed PUT URL after the
 * same auth/entitlement/quota checks as /api/media/upload (declared size
 * is provisional); PATCH finalizes — verifies the object's REAL size and
 * type against the per-type cap (deleting it on violation, so a lying
 * client gains nothing), attaches the download token, and writes the
 * Firestore doc + byte counter. Zips are stored as plain objects, never
 * extracted.
 *
 * **This route working is not the same as the upload working.** The leg that
 * carries the bytes runs in the browser, cross-origin, and is gated by a
 * thing no code in this repo executes: the bucket's CORS configuration. With
 * none, the mint below still returns a perfectly good 200 and the `PUT` never
 * happens — which is how AGL-1317 was closed while every large upload was
 * broken (AGL-1408). The policy is `cloud/storage-cors.json`; how it is
 * applied, and which origins it does and does not cover, is
 * `docs/STORAGE_MANUAL_CONFIG.md`.
 */
async function handler(request: Request): Promise<Response> {
  const { method, query, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST' && method !== 'PATCH') {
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
    const bucket = firebaseAdmin
      .app()
      .storage()
      .bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET)

    // Quota/entitlements ride the owning org's doc (AGL-238).
    const org = scope.billing
    const counterRef = scope.scopeRef.collection('counters').doc('media')

    if (method === 'POST') {
      const contentType = normalizeUploadContentType(
        String(body?.contentType ?? ''),
        String(body?.fileName ?? ''),
      )
      const sizeBytes = Number(body?.sizeBytes ?? 0)
      // One allowlist (AGL-1465): resolves a ceiling for every accepted
      // type — images included, which is AGL-1454's fix — and `undefined`
      // for exactly the types this route must refuse.
      const maxBytes = signedUploadMaxBytes(contentType)
      if (!maxBytes) {
        return Response.json({
          error: SIGNED_UPLOAD_TYPES_MESSAGE,
        }, { status: 415 })
      }
      // An audio file's rights confirmation (AGL-3716), asked at the mint so
      // a file sent without one never reaches the bucket. Finalize asks again
      // and is the request that stores it.
      {
        const rights = audioRightsVerdict({
          contentType,
          confirmed: body?.[AUDIO_RIGHTS_FIELD],
          purpose: body?.[MEDIA_UPLOAD_PURPOSE_FIELD],
          isPrivate: body?.['private'],
          uid: decoded.uid,
        })
        if (rights.refusal) return audioRightsRefusal(rights.refusal)
      }
      // Video ingress is behind a release flag (AGL-2830). Refused before a
      // URL exists, so no bytes can reach the bucket.
      {
        const refusal = await videoUploadPausedRefusal({
          contentType,
          orgId: scope.orgId,
        })
        if (refusal) return refusal
      }
      // The site the upload is made from, checked here as well as at finalize
      // so a site this org does not own is refused before any bytes move.
      // Finalize is where it is written, and it checks again there.
      {
        const uploadSite = await resolveUploadSite(scope, body)
        if ('error' in uploadSite) {
          return Response.json(
            { error: uploadSite.error.message },
            { status: uploadSite.error.status },
          )
        }
      }
      if (
        !Number.isFinite(sizeBytes) ||
        sizeBytes <= 0 ||
        sizeBytes > maxBytes
      ) {
        return Response.json({
          error: `File is empty or too large (${Math.round(
            maxBytes / 1024 / 1024,
          )}MB max)`,
        }, { status: 413 })
      }
      // Video, PDF, ZIP and documents all ride the videoMedia entitlement
      // (AGL-162's "video & file uploads" tier gate). Images do NOT — they
      // are on every plan, and since AGL-1454 gave them a ceiling they can
      // reach this route, so the gate can no longer be unconditional.
      if (
        requiresFileUploadEntitlement(contentType) &&
        !checkEntitlement(org as any, 'videoMedia')
      ) {
        return Response.json({ error: 'Video and file uploads require a Pro plan' }, { status: 403 })
      }
      {
        // Storage quota applies to every org; a plan-less org resolves as
        // `free` (250 MB cap), not unmetered. Metered plans bill past the
        // metered plans (AGL-1886) — see `utils/storage-overage.ts`.
      // ONE org-wide band across every media scope (AGL-2075). The counter
      // used to be read per scope and checked against `storagePerHostMb`,
      // which handed the org library a second full band of its own — a free
      // org's real ceiling was 250 MB + 250 MB against a published 250 MB.
      // The pool is what `meteredIncludedAllowance` and the usage alert
      // already measure, so ingress now refuses at the band the invoice bills
      // past.
        const band = await resolveOrgMediaBand({
          firestore: scope.scopeRef.firestore,
          orgId: scope.orgId,
          org: org as any,
          currentHostId: scope.collection === 'hosts' ? scope.scopeId : null,
        })
        const usedMb = (band.usedBytes + sizeBytes) / (1024 * 1024)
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

      // Real folders: the signed URL is path-bound, so the destination
      // folder is decided here (the finalize PATCH re-derives it).
      const folderId =
        typeof body?.folderId === 'string' && body.folderId
          ? String(body.folderId).slice(0, 64)
          : null
      const folderPath = await folderStoragePath(scope.scopeRef, folderId)
      const mediaId = createResourceUid()
      const file = bucket.file(
        `${scope.base}/media/` +
          (folderPath ? `${folderPath}/` : '') +
          mediaId,
      )
      const [uploadUrl] = await file.getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: Date.now() + SIGNED_URL_TTL_MS,
        contentType,
      })
      return Response.json({ mediaId, uploadUrl, contentType }, { status: 200 })
    }

    // PATCH — finalize after the client's direct PUT.
    const mediaId = String(body?.mediaId ?? '')
    const fileName = String(body?.fileName ?? 'upload').slice(0, 200)
    const folderId =
      typeof body?.folderId === 'string' && body.folderId
        ? String(body.folderId).slice(0, 64)
        : null
    if (!mediaId) return Response.json({ error: 'Missing mediaId' }, { status: 400 })
    const folderPath = await folderStoragePath(scope.scopeRef, folderId)
    const objectPath =
      `${scope.base}/media/` + (folderPath ? `${folderPath}/` : '') + mediaId
    const file = bucket.file(objectPath)
    const [exists] = await file.exists()
    if (!exists) {
      return Response.json({ error: 'Upload not found — retry' }, { status: 409 })
    }
    const [metadata] = await file.getMetadata()
    const declaredBytes = Number(metadata.size ?? 0)
    const contentType = String(metadata.contentType ?? '')
    const maxBytes = signedUploadMaxBytes(contentType)
    if (!maxBytes || declaredBytes > maxBytes) {
      await file.delete().catch(() => undefined)
      return Response.json({ error: 'Uploaded object rejected' }, { status: 415 })
    }
    // The rights confirmation again, at finalize (AGL-3716): this is the
    // request that writes the document, so it is the one whose answer is
    // stored. A refusal deletes the object like every finalize refusal.
    const rights = audioRightsVerdict({
      contentType,
      confirmed: body?.[AUDIO_RIGHTS_FIELD],
      purpose: body?.[MEDIA_UPLOAD_PURPOSE_FIELD],
      isPrivate: body?.['private'],
      uid: decoded.uid,
    })
    if (rights.refusal) {
      await file.delete().catch(() => undefined)
      return audioRightsRefusal(rights.refusal)
    }
    // The video flag again, at finalize (AGL-2830). A URL minted before the
    // flag closed stays valid for its whole TTL, and by now the object is in
    // the bucket, so a refusal deletes it like every other finalize refusal.
    {
      const refusal = await videoUploadPausedRefusal({
        contentType,
        orgId: scope.orgId,
      })
      if (refusal) {
        await file.delete().catch(() => undefined)
        return refusal
      }
    }
    // The site the upload was made from, which the org's Default sharing can
    // narrow the new asset to — checked again rather than trusted from the
    // mint, because this is the request that writes it. A refusal deletes the
    // object like every other finalize refusal: it is already in the bucket,
    // and without a document it is billed to nobody and readable by nobody.
    const uploadSite = await resolveUploadSite(scope, body)
    if ('error' in uploadSite) {
      await file.delete().catch(() => undefined)
      return Response.json(
        { error: uploadSite.error.message },
        { status: uploadSite.error.status },
      )
    }

    /**
     * STRUCTURAL inspection (AGL-1475) on the route that never sees a byte.
     *
     * This is the chokepoint that made the whole question awkward, and the
     * reason a scanner "wired to the other three" would have been theatre:
     * the browser PUTs straight to GCS with a signed URL, so by the time
     * anything of ours can look, the object is already in the bucket — and
     * downloading it back to look properly is the exact cost this route
     * exists to avoid. A 200 MB video pulled into the function to be sniffed
     * would cost more than the feature.
     *
     * It does not have to be. Every signature `inspectUploadBytes` knows sits
     * either in the first few bytes or, for a document archive's central
     * directory, in the last few. So this takes two RANGED GETs of a few KB
     * instead of the file: {@link UPLOAD_INSPECTION_HEAD_BYTES} from the
     * front always, and {@link UPLOAD_INSPECTION_TAIL_BYTES} from the back
     * only for the document types whose macro entries live there — which is
     * never a video. The signed route therefore reaches the same verdict as
     * the three in-process routes for a rounding error in egress, and the
     * asymmetry AGL-1475 called "the design question" turns out not to need
     * an asymmetric answer.
     *
     * A refusal DELETES the object, for the same reason the quarantine branch
     * below does: it is already in the bucket, an object with no media
     * document is billed to nobody and readable by nobody, and leaving it
     * would grow the bucket forever. Ordered before the deny-list read, the
     * counter, the document and variant generation.
     *
     * Structure only — NOT an antivirus scan. See `upload-inspection.ts`.
     */
    {
      const headEnd = Math.min(declaredBytes, UPLOAD_INSPECTION_HEAD_BYTES) - 1
      let head: Buffer | null = null
      let tail: Buffer | null = null
      try {
        if (headEnd >= 0) {
          const [chunk] = await file.download({ start: 0, end: headEnd })
          head = chunk
        }
        if (
          head &&
          uploadInspectionNeedsTail(contentType) &&
          declaredBytes > UPLOAD_INSPECTION_HEAD_BYTES
        ) {
          const start = Math.max(0, declaredBytes - UPLOAD_INSPECTION_TAIL_BYTES)
          const [chunk] = await file.download({ start, end: declaredBytes - 1 })
          tail = chunk
        }
      } catch {
        /**
         * Fail OPEN on a ranged-read error, matching the deny list below and
         * the lockdown core. An unreachable Storage object is an outage, not
         * a detection, and a GCS blip must not start refusing every large
         * upload on the platform. The residual risk is stated rather than
         * traded away: during such a blip an object finalizes uninspected.
         */
        head = null
      }
      if (head) {
        const refusal = inspectUploadBytes({
          bytes: head,
          tail,
          contentType,
          fileName,
        })
        if (refusal) {
          await file.delete().catch(() => undefined)
          return Response.json(
            { error: refusal.message, code: refusal.code },
            { status: 415, headers: { 'cache-control': 'no-store' } },
          )
        }
      }
    }

    /**
     * SVG sanitization (AGL-1474), the awkward half.
     *
     * On this route the bytes NEVER pass through the server on the way in —
     * the browser PUTs them straight to GCS with a signed URL — so finalize
     * is the first moment anything of ours can look at them, and it is
     * therefore where the strip has to happen. AGL-1454 made this reachable
     * for images at all (before it, every image took the base64 route), so
     * an SVG over 3 MB arrives here and nowhere else.
     *
     * Only SVG is ever downloaded: the 200 MB videos this route exists for
     * are never pulled back into the function. The re-save changes the
     * object's size and md5, so both are re-read rather than reused.
     */
    let actualBytes = declaredBytes
    let contentHash = storageContentHash(metadata.md5Hash)
    /**
     * The strong quarantine digest (AGL-1614, decided by AGL-1629).
     *
     * AGL-1614 could only fill this in on the SVG branch below, and argued
     * that the rest of the route could not have one: the bytes go
     * browser→GCS, GCS computes md5 and crc32c but never sha256, and
     * `file.download()` on a 200 MB video is the exact cost this route
     * exists to avoid. A client-computed value was never an option — the
     * quarantine key is a security control, and a value the uploader
     * chooses is one a re-uploader can choose to miss with.
     *
     * AGL-1629 took the decision the issue deferred, on two facts that were
     * not available when it was filed. First, AGL-1475 already made this
     * handler read bytes (a 4 KB head, a 64 KB tail), so the question is no
     * longer whether to read but how much. Second, the production media
     * bucket measured 182 source objects / 42.70 MiB, largest 7.38 MiB, no
     * video at all — the 200 MB video is a ceiling, not a population, and
     * must not be allowed to price the other 99%.
     *
     * So: digest every object up to {@link MEDIA_STRONG_DIGEST_MAX_BYTES}
     * by STREAMING it (constant memory, ~$0.0057 of egress at the ceiling
     * and ~$0.00003 at the measured mean), and above it write nothing and
     * degrade exactly as before. 50 MiB is not a round number for comfort —
     * it is the largest NON-VIDEO cap on this route, so no PDF, image,
     * archive or deck can ever be too big for a strong digest. Only video
     * can, and only past 50 MB.
     *
     * What that buys is the property the takedown lever always claimed and
     * never had: the same bytes present the same key whichever route
     * carried them. See `media-strong-digest.ts` for the full argument and
     * the numbers.
     */
    let contentSha256: string | undefined
    let svgRemoved: string[] = []
    /**
     * The stored original is the optimized file (`optimizeMediaOriginal`),
     * as on the direct route. This leg is where most large photos arrive —
     * a phone picture over ~3 MB — so it is where the saving is largest. The
     * image is fetched (up to the 15 MB image ceiling, which the variant
     * generator below would fetch anyway), re-encoded and written back in
     * place of the upload BEFORE the digest, the quarantine key, the quota
     * gate and the counter measure it. The fetched bytes are kept, so the
     * variants below generate from them instead of downloading again.
     */
    const original = await optimizeStoredMediaOriginal({
      contentType,
      sizeBytes: declaredBytes,
      // Off for this upload when the workspace setting says so, or the
      // caller may and did ask (AGL-4259). Read from the FINALIZE body: it is
      // the request that decides what is stored.
      enabled: await uploadCompresses(scope, body?.['optimize']),
      readSource: async () => (await file.download())[0],
      save: (bytes) => file.save(bytes, { contentType }).then(() => undefined),
    })
    if (original) {
      contentSha256 = createHash('sha256')
        .update(new Uint8Array(original.buffer))
        .digest('hex')
      if (original.optimizedFrom) {
        const [rewritten] = await file.getMetadata()
        actualBytes = Number(rewritten.size ?? original.buffer.length)
        contentHash = storageContentHash(rewritten.md5Hash)
      }
    }
    if (isSvgUploadType(contentType)) {
      const [raw] = await file.download()
      const sanitized = sanitizeSvgBuffer(raw)
      // The bytes are in hand either way here, so hash the ones that will
      // actually be served. An SVG is also the likeliest malware quarantine
      // target on this route, which is what makes the branch worth it.
      contentSha256 = createHash('sha256')
        .update(new Uint8Array(sanitized.changed ? sanitized.buffer : raw))
        .digest('hex')
      if (sanitized.changed) {
        await file.save(sanitized.buffer, { contentType })
        const [rewritten] = await file.getMetadata()
        actualBytes = Number(rewritten.size ?? sanitized.buffer.length)
        contentHash = storageContentHash(rewritten.md5Hash)
        svgRemoved = sanitized.removed
      }
    }
    if (!contentSha256) {
      /**
       * Everything that is not an SVG (AGL-1629).
       *
       * Streamed, never `download()`ed: at the ceiling that would be 50 MiB
       * of function heap on a handler that goes on to hold a `sharp`
       * pipeline. `actualBytes` rather than `declaredBytes` because a
       * sanitizing re-save above changes the object, and a digest of bytes
       * that are no longer in the bucket is worse than none.
       *
       * Ordered BEFORE the deny-list consult below, which is the only
       * ordering that makes the strong key usable at ingestion rather than
       * only at delivery. Fail-soft by construction: an over-ceiling object
       * or an unreadable one leaves `contentSha256` absent, and every
       * quarantine consumer already falls back to the legacy hash and then
       * to the per-asset key.
       */
      const digest = await storedObjectSha256({
        file: file as never,
        sizeBytes: actualBytes,
        maxBytes: MEDIA_STRONG_DIGEST_MAX_BYTES,
      })
      contentSha256 = digest.sha256
    }
    /**
     * Asset quarantine at INGESTION (AGL-1613) — and the chokepoint where
     * the coverage has to be stated rather than implied.
     *
     * **What this catches.** Every object whose `contentHash` GCS gave us,
     * plus — since AGL-1629 — the full `contentSha256` for every object up
     * to {@link MEDIA_STRONG_DIGEST_MAX_BYTES}, which is every type on this
     * route except video past 50 MB.
     *
     * **What it does not, and cannot.** The mint (`POST`) leg is not gated:
     * it hands out a signed URL before any byte exists, so there is nothing
     * to look up. Video above the digest ceiling still presents only the
     * md5-derived `contentHash`, which the direct route never produces, so
     * for THAT class quarantine still bites within an ingestion path rather
     * than across them — the bounded residual AGL-1629 accepted rather than
     * pay a full 200 MB read on every finalize. A composite object, which
     * GCS gives no md5 for and reports no size for, carries no digest at
     * all and cannot be matched here; the CDN's per-asset fallback key is
     * what still covers it at delivery.
     *
     * The object is already in the bucket by the time we can ask, so a
     * refusal DELETES it — exactly as the quota branch below does, and for
     * the same reason: an object with no media document is billed to nobody
     * and readable by nobody, and leaving it would grow the bucket forever.
     * This runs before the counter, before the document and before variant
     * generation, so a refused finalize moves no billing input and mints no
     * derived artifacts.
     */
    {
      const refusal =
        (await quarantinedUploadRefusal({
          contentSha256,
          contentHash,
        })) ??
        // The upload's own digest, when the stored file is the optimized one.
        (original ? await quarantinedUploadedOriginalRefusal(original) : null)
      if (refusal) {
        await file.delete().catch(() => undefined)
        return refusal
      }
    }
    {
      // Storage quota applies to every org; a plan-less org resolves as
      // `free` (250 MB cap), not unmetered. Same gate as the POST above
      // (AGL-1886) — the two must not disagree about whether these bytes fit,
      // or a customer signs a URL they are then refused at finalize.
      // ONE org-wide band across every media scope (AGL-2075). The counter
      // used to be read per scope and checked against `storagePerHostMb`,
      // which handed the org library a second full band of its own — a free
      // org's real ceiling was 250 MB + 250 MB against a published 250 MB.
      // The pool is what `meteredIncludedAllowance` and the usage alert
      // already measure, so ingress now refuses at the band the invoice bills
      // past.
      const band = await resolveOrgMediaBand({
        firestore: scope.scopeRef.firestore,
        orgId: scope.orgId,
        org: org as any,
        currentHostId: scope.collection === 'hosts' ? scope.scopeId : null,
      })
      const usedMb = (band.usedBytes + actualBytes) / (1024 * 1024)
      const gate = mediaStorageGate({
        org: org as any,
        usedMb,
        allowanceMb: band.allowanceMb,
        billsOverage: scopeBillsStorageOverage(scope.collection),
      })
      if (!gate.allowed) {
        await file.delete().catch(() => undefined)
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

    /**
     * The four fields the bytes were carrying, and nobody collected (AGL-1476).
     *
     * `variants`, `width`, `height` and `uploadedBy` are all written by
     * `/api/media/upload` and were all ABSENT here — not empty, absent — for
     * one reason: on this route the bytes go browser→GCS and the function only
     * ever saw a path. That was harmless while everything reaching finalize was
     * video, PDF or ZIP, none of which has variants or readable dimensions.
     * AGL-1465 gave images a signed-path ceiling, so since 2026-08-13 every
     * image between 3 MB and 15 MB lands here — which inverted the feature:
     * the assets that most need a 320px WebP became the only ones that got
     * none. Measured that day, same library, image against image so the ROUTE
     * is the only variable: a 6,606,921 B PNG through here answered `?w=320`
     * with 6,606,921 B of `image/png`; a 2,168,376 B PNG through the base64
     * route answered it with 31,566 B of `image/webp`.
     *
     * ## Why the bytes are fetched here rather than by a job
     *
     * The three options are AGL-1476's. Raising the threshold loses on
     * arithmetic — Vercel caps the body at 4.5 MB and base64 inflates by 4/3,
     * so ~3.3 MB is the ceiling and the threshold is already 3 MB. A deferred
     * job loses on something less obvious: **it does not avoid the download.**
     * The bytes are in storage either way, so a job must fetch exactly the same
     * object into exactly the same kind of function; all it moves is WHEN. And
     * the beat that exists is `pluginJobsBeat`, which POSTs the TENANT app
     * (`cloud/functions/src/index.ts`) — a different deployment, whose
     * `next.config.js` names `sharp` nowhere, so it would mean re-solving
     * AGL-1471 in a second runtime that no probe has ever answered `ok` for.
     * It would also need a `variantsPending` marker and a collectionGroup
     * index, because Firestore cannot query for a missing field. That is a
     * production index, a second document write and an unproven encoder, to
     * relocate a download that stays the same size.
     *
     * So: fetched here, and bounded. Not a new property of this handler —
     * finalize has downloaded the whole object on this path since AGL-1474,
     * unbounded, for every SVG. What is new is that the fetch is the LAST
     * thing attempted rather than the first: widths are decided from the
     * header, so a video is never pulled back and a free org never pays for
     * bytes its plan cannot serve.
     */
    const isImage = isImageUploadType(contentType)
    // The header only — see `IMAGE_HEADER_PROBE_BYTES`. Never for an SVG: it
    // has no raster header, and its bytes are already in hand above.
    let dimensions: { width: number; height: number } | null = null
    if (isImage && !isSvgUploadType(contentType)) {
      const [header] = await file.download({
        start: 0,
        end: IMAGE_HEADER_PROBE_BYTES - 1,
      })
      dimensions = readImageDimensions(new Uint8Array(header))
    }
    // The SAME boolean that decides `cdnPath` below, which is what AGL-1468
    // relied on to rule the entitlement out as a cause. A free workspace serves
    // raw storage URLs, so WebP it can never reference would be bytes nobody
    // reads — but dimensions and the uploader are not CDN features and land
    // regardless.
    // A private asset (AGL-1051) gets no `cdnPath`, no variants and no
    // download token, exactly as on the direct route: its bytes are reached
    // only through a signed link minted per view. A call recording filed on
    // a CRM activity is uploaded this way, and is usually past the direct
    // route's ~3 MB.
    const isPrivateUpload = body?.['private'] === true
    const cdnAllowed = checkEntitlement(org as never, 'mediaCdn') && !isPrivateUpload
    // Variants remain an optimization and still never fail the upload
    // (AGL-1468) — and a failure is still WRITTEN DOWN, on the document and on
    // the counter, because three weeks of silent breakage cost 174 assets.
    //
    // No eligibility pre-check here on purpose: `generateStoredMediaVariants`
    // decides the widths BEFORE it calls `readSource`, so a video, an SVG or a
    // source already narrower than 320px returns `{ variants: [] }` having
    // touched storage exactly zero times. Restating that rule at the call site
    // is how the two copies AGL-1468 collapsed came to disagree in the first
    // place.
    //
    // The display copy rides the same call (AGL-3486); see the direct route.
    // When the optimizer above already holds the bytes, they are generated
    // from directly rather than fetched a second time.
    const saveVariant = (path: string, bytes: Buffer, type: string) =>
      bucket.file(path).save(bytes, {
        contentType: type,
        metadata: {
          cacheControl: 'public, max-age=31536000, immutable',
        },
      })
    const display = mediaOriginalWantsDisplayCopy(original?.optimizedFrom)
    const variantOutcome = !cdnAllowed
      ? null
      : original
        ? await generateMediaVariants({
            buffer: original.buffer,
            contentType,
            sourceWidth: dimensions?.width,
            objectPath,
            display,
            saveVariant,
          })
        : await generateStoredMediaVariants({
            contentType,
            sizeBytes: actualBytes,
            sourceWidth: dimensions?.width,
            objectPath,
            display,
            readSource: async () => (await file.download())[0],
            saveVariant,
          })
    const variantsError = variantOutcome?.error

    /*
     * The video half (AGL-2742), and the reason it arrives in the FINALIZE
     * body rather than being read here.
     *
     * This route never holds the video. The browser PUT it straight to GCS
     * and this function was handed a path — which is exactly why the block
     * above is careful never to pull one back. A duration and a frame size
     * live in an MP4's `moov` atom, which the format permits at the END of
     * the file, so reading them server-side means downloading up to 200 MB
     * to learn twelve bytes. A poster frame is worse: it needs a decoder,
     * and there is none in this runtime at any price the budget allows.
     *
     * The uploader's browser had both, for free, before the PUT. So it
     * measures and captures, and sends the result along with the finalize
     * call it was already making. The poster rides base64 in this body and
     * is bounded well under the 4.5 MB platform wall; the numbers are
     * client data and are bounded by `normalizeVideoMetadata` before they
     * reach the document.
     */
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

    // What the file carries inside itself (AGL-3331). This leg never holds
    // the bytes, so the reader pulls them by range — a film costs its
    // `moov` box, not its 200 MB — and it is time-boxed: an upload never
    // waits on a caption, and an asset it skips is read when its Details
    // drawer first opens.
    const embeddedMetadata = await embeddedMetadataAtIngress({
      contentType,
      reader: storageObjectReader(file, actualBytes),
      ...(contentSha256 ? { contentSha256 } : {}),
    })

    // No token on a private object: a raw download URL is the one thing a
    // private asset must never have, so none is minted (set-private deletes
    // the field for the same reason).
    let url: string | null = null
    if (!isPrivateUpload) {
      const token = randomUUID()
      await file.setMetadata({
        metadata: { firebaseStorageDownloadTokens: token },
      })
      url =
        `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/` +
        `${encodeURIComponent(objectPath)}` +
        `?alt=media&token=${token}`
    }
    await scope.scopeRef.collection('media').doc(mediaId).set({
      fileName,
      contentType,
      sizeBytes: actualBytes,
      ...(url ? { url } : {}),
      storagePath: objectPath,
      folderId,
      // What the library filters and searches by (AGL-3327), as the direct
      // upload route writes it.
      ...mediaFilterKeys({
        fileName,
        contentType,
        ...(dimensions ?? {}),
        video: videoFields['video'],
        // The details read above join the search (AGL-3339).
        embeddedMetadata,
        contentSha256,
      }),
      // AGL-1476 — the four fields that only `/api/media/upload` used to
      // write. `dimensions` spreads to nothing when the header was
      // unreadable, exactly as on that route: best-effort metadata, never a
      // gate. `variants` is written unconditionally, so a document or a video
      // finalizes with `[]` — the same shape it gets through the base64 route,
      // and the reason `[]` on a `.pptx` is a design statement rather than a
      // symptom.
      ...(dimensions ?? {}),
      // AGL-2742: `video`, `poster` and `posterError`, or nothing at all for
      // every non-video. Spread for the same reason `dimensions` is — an
      // asset that has none of them carries none of the keys, so `poster`
      // being absent is a fact a query can use rather than a null to test.
      ...videoFields,
      uploadedBy: decoded.uid,
      // Who confirmed an audio file's rights, and when (AGL-3716).
      ...rights.fields,
      // What was uploaded, when the stored file is the optimized one.
      ...(original?.optimizedFrom ? { optimizedFrom: original.optimizedFrom } : {}),
      // `variants`, their encoder generation and the display copy
      // (AGL-3486), as the direct route writes them.
      ...(variantOutcome
        ? mediaVariantDocFields(variantOutcome)
        : { variants: [] as number[] }),
      // Only when something actually went wrong (AGL-1468). An asset with
      // nothing to generate — an SVG, a video, a source already narrower than
      // 320px — is the common case and must not carry a fault marker, or the
      // marker stops meaning anything.
      ...(variantsError ? { variantsError } : {}),
      // GCS already hashed these bytes; `getMetadata()` above handed it to
      // us free. Without it `serveMediaCdn` sets NO ETag, so an edge
      // revalidation re-streams the whole object instead of taking a 304 —
      // on the one route that carries 200 MB videos. Spread so a missing
      // md5 (composite objects) writes no field at all rather than a null.
      // Re-read after a sanitizing re-save (AGL-1474), or the ETag and the
      // immutable URL would both pin bytes that are no longer in the bucket.
      ...(contentHash ? { contentHash } : {}),
      // AGL-1614/AGL-1629, and spread for the same reason: absent means
      // "no strong digest was taken" — on this route, an object over the
      // 50 MiB ceiling or one whose read failed — which every quarantine
      // consumer already handles by falling back to `contentHash` and then
      // to the per-asset key. A null here would read as a hash.
      ...(contentSha256 ? { contentSha256 } : {}),
      // AGL-1474 — absent on every clean asset. See `/api/media/upload`.
      ...(svgRemoved.length ? { svgSanitized: svgRemoved } : {}),
      // AGL-3331 — absent when the format has no reader or the read gave up.
      ...(embeddedMetadata ? { embeddedMetadata } : {}),
      // The org's Default sharing applied to the site the upload was made
      // from, same as the direct upload route (AGL-1043/1048) — the scoped
      // reads need the field present on every asset.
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
      // Stable mediaId-keyed CDN URL (AGL-829), same rule as the direct
      // route — parity matters now that PDFs/zips can land here (AGL-1317).
      ...mediaCdnPathCreateField({
        billing: org,
        cdnScope: scope.cdnScope,
        mediaId,
        isPrivate: isPrivateUpload,
      }),
      ...(isPrivateUpload ? { private: true } : {}),
      createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
    })
    await counterRef.set(
      {
        bytes: firebaseAdmin.firestore.FieldValue.increment(actualBytes),
        count: firebaseAdmin.firestore.FieldValue.increment(1),
        // Rides the write that was already happening, so the visibility costs
        // zero extra Firestore operations (AGL-1468). Variant BYTES stay out
        // of `bytes` by standing policy — derived artifacts the platform can
        // regenerate are not billed to the host.
        ...(variantsError
          ? {
              variantFailures:
                firebaseAdmin.firestore.FieldValue.increment(1),
            }
          : {}),
      },
      { merge: true },
    )
    // A finalized video goes to the delivery provider after the response,
    // when one is configured and its release flag is on for the org
    // (AGL-2824). The finalize itself never waits on the copy.
    scheduleMediaDeliveryCopies({ scope, mediaId, contentType })
    return Response.json({ mediaId, url }, { status: 200 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Signed upload failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
/**
 * Finalize now fetches up to 15 MB back and runs three `sharp` encodes over it
 * (AGL-1476), on a handler that previously did metadata work and one SVG
 * download.
 *
 * Declared rather than left at the account default because of what that
 * default just cost elsewhere: `move-assets` declared none, was cut off
 * mid-loop by the platform, and returned a gateway timeout the client could
 * only render as a bare "Move failed" — see `utils/server/media-move.ts`. The
 * same shape here would abandon a finalize between the object landing in the
 * bucket and the Firestore document existing, which is an orphaned upload
 * rather than a slow one.
 *
 * Headroom, not a licence for unbounded work: the generation itself is bounded
 * by `MEDIA_VARIANT_SOURCE_MAX_BYTES`, and a pathological source (a
 * decompression bomb that is small on disk and enormous in pixels) is refused
 * by `sharp`'s own `limitInputPixels` and lands in the `variantsError` path
 * like any other failure.
 */
export const maxDuration = 60
export { handler as POST, handler as PATCH }
