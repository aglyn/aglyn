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
 * Adding one file, whose bytes the server already holds, to a media library
 * (AGL-4265).
 *
 * This is the core of the v1 API's `POST /v1/media`, moved out of the console
 * so code that does not run there — the commerce plugin's WooCommerce
 * connector on the tenant app — stores a file exactly as the API does: the
 * same allow-list, size cap, structural inspection, SVG sanitizing,
 * optimizing, takedown ledger, plan entitlement, storage band, Storage write,
 * CDN copies, embedded details, document fields, counter and delivery copies.
 *
 * It comes in two halves because the API takes its idempotency claim between
 * them: {@link prepareMediaIngest} holds every refusal about the file itself,
 * which must never take a claim, and {@link commitMediaIngest} everything
 * conditional and every write. {@link addMediaToLibrary} runs both, for a
 * caller with no claim to take.
 */
import type { AglynOrganization } from '@aglyn/aglyn'
import { mediaFilterKeys } from '@aglyn/aglyn/app-utils/media-metadata'
import { resolveUploadCompression } from '@aglyn/aglyn/app-utils/media-upload-compression'
import {
  directUploadMaxBytes,
  isAllowedUploadType,
  isAudioUploadType,
  isImageUploadType,
  isVideoUploadType,
  normalizeUploadContentType,
  requiresFileUploadEntitlement,
  UPLOAD_TYPES_MESSAGE,
  VIDEO_UPLOADS_PAUSED_CODE,
  VIDEO_UPLOADS_PAUSED_MESSAGE,
} from '@aglyn/aglyn/app-utils/media-upload-limits'
import {
  isSvgUploadType,
  sanitizeSvgBuffer,
} from '@aglyn/aglyn/app-utils/sanitize-svg'
import {
  mediaStorageGate,
  scopeBillsStorageOverage,
} from '@aglyn/aglyn/app-utils/storage-overage'
import {
  checkEntitlement,
  createResourceUid,
  defaultScopeForNewResource,
  inspectUploadBytes,
  readImageDimensions,
} from '@aglyn/aglyn/server'
import { createHash, randomUUID } from 'crypto'
import { Timestamp } from 'firebase-admin/firestore'
import { firebaseAdmin } from './firebase-admin'
import { scheduleMediaDeliveryCopies } from './media-delivery-copies'
import { embeddedMetadataAtIngress } from './media-embedded'
import {
  mediaOriginalWantsDisplayCopy,
  type MediaOriginalOutcome,
  optimizeMediaOriginal,
  uploadedOriginalQuarantineKeys,
} from './media-original'
import { getMediaQuarantine } from './media-quarantine'
import { folderStoragePath, mediaCdnPathCreateField } from './media-scope'
import { resolveOrgMediaBand } from './media-storage-band'
import { generateMediaVariants, mediaVariantDocFields } from './media-variants'
import { videoUploadsOpenForOrg } from './video-uploads'

/** The library a file is added to: a site's, or the org's shared one. */
export interface MediaIngestScope {
  collection: 'hosts' | 'orgs'
  /** Storage prefix and Firestore parent: `hosts/{id}` or `orgs/{id}`. */
  base: string
  /** The site, when the library is a site's. */
  hostId?: string | null
  /** The segment the CDN path carries: `{hostId}` or `org:{orgId}`. */
  cdnScope: string
}

/**
 * Why a file was not added. `status` is the HTTP status the v1 API answers
 * with, so a caller with a response to write maps it without a table of its
 * own; `code` is the API's code.
 */
export interface MediaIngestRefusal {
  ok: false
  status: 403 | 413 | 415 | 451
  code: string
  message: string
}

/** A file checked and ready to store: what {@link prepareMediaIngest} answers. */
export interface PreparedMediaIngest {
  ok: true
  fileName: string
  contentType: string
  /** The bytes that will be stored: sanitized and optimized. */
  buffer: Buffer
  contentSha256: string
  contentHash: string
  original: MediaOriginalOutcome
  /** What sanitizing removed from an SVG, when it removed anything. */
  svgRemoved?: string[]
}

export interface MediaIngestAdded {
  ok: true
  mediaId: string
  /** The Storage download URL written to the document's `url`. */
  url: string
  /** The stable CDN path, when the plan has the CDN and the file is public. */
  cdnPath?: string
  storagePath: string
  contentType: string
  sizeBytes: number
}

export type MediaIngestResult = MediaIngestAdded | MediaIngestRefusal

/**
 * Every refusal about the file itself, and the bytes to store.
 *
 * In this order, which is the API's: the type is normalized and checked
 * against the allow-list (415), a video against its release flag (AGL-2830,
 * 403), the size against the type's direct-upload cap
 * measured on the bytes rather than on anything declared (413), the structure
 * inspected (415); then an SVG is sanitized and an image's original optimized
 * BEFORE hashing, so the digest and the counter describe the bytes stored.
 */
export async function prepareMediaIngest(input: {
  /** The org whose release flag decides whether a video may be stored. */
  orgId: string
  /**
   * The video flag's answer when the caller has already asked it, as the
   * API does before it decodes the body; asked here otherwise.
   */
  videoUploadsOpen?: boolean
  bytes: Buffer
  /** As declared; corrected by the file's extension. */
  contentType: string
  fileName: string
  /**
   * The compression decision (`resolveUploadCompression`), or how to reach
   * it: a function is asked only once the file has passed every check above
   * it, so a refused file costs no membership read.
   */
  optimize: boolean | (() => Promise<boolean>)
}): Promise<PreparedMediaIngest | MediaIngestRefusal> {
  const fileName = String(input.fileName ?? 'upload').slice(0, 200)
  const contentType = normalizeUploadContentType(input.contentType, fileName)
  if (!isAllowedUploadType(contentType)) {
    return refusal(415, 'unsupported_media_type', UPLOAD_TYPES_MESSAGE)
  }
  if (
    isVideoUploadType(contentType) &&
    !(input.videoUploadsOpen ?? (await videoUploadsOpenForOrg(input.orgId)))
  ) {
    return refusal(403, VIDEO_UPLOADS_PAUSED_CODE, VIDEO_UPLOADS_PAUSED_MESSAGE)
  }
  const bytes = input.bytes
  const maxBytes = Number(directUploadMaxBytes(contentType) ?? 0)
  if (!maxBytes || bytes.length > maxBytes) {
    return refusal(
      413,
      'file_too_large',
      `File is too large (${Math.round(maxBytes / 1024 / 1024)}MB max for ${contentType})`,
    )
  }
  // Structure only, not an antivirus scan (AGL-1475): `upload-inspection.ts`
  // holds the exact boundary.
  const inspection = inspectUploadBytes({ bytes, contentType, fileName })
  if (inspection) return refusal(415, inspection.code, inspection.message)

  const svg = isSvgUploadType(contentType) ? sanitizeSvgBuffer(bytes) : null
  const original = await optimizeMediaOriginal({
    buffer: svg ? svg.buffer : bytes,
    contentType,
    enabled: typeof input.optimize === 'function' ? await input.optimize() : input.optimize,
  })
  const buffer = original.buffer
  const contentSha256 = createHash('sha256').update(new Uint8Array(buffer)).digest('hex')
  return {
    ok: true,
    fileName,
    contentType,
    buffer,
    contentSha256,
    contentHash: contentSha256.slice(0, 16),
    original,
    ...(svg?.removed?.length ? { svgRemoved: svg.removed } : {}),
  }
}

/**
 * Everything conditional, then every write, for a file
 * {@link prepareMediaIngest} accepted.
 *
 * Refuses when the digest (or the upload's own, when the stored file is the
 * optimized one) is on the takedown ledger (451), when a video or document
 * needs a plan the org lacks (403) and when the org-wide storage band says no
 * (403). Otherwise it saves the object with a download token inside its
 * folder's Storage prefix, makes the CDN copies when the plan has the CDN and
 * the file is public, reads the file's embedded details, creates the media
 * document, increments the billed counter LAST, and schedules a video's
 * delivery copies.
 */
export async function commitMediaIngest(input: {
  firestore: FirebaseFirestore.Firestore
  org: Partial<AglynOrganization>
  orgId: string
  scope: MediaIngestScope
  scopeRef: FirebaseFirestore.DocumentReference
  prepared: PreparedMediaIngest
  /** Read as the API reads its body: any truthy value, as a string. */
  alt?: unknown
  folderId?: unknown
  isPrivate?: boolean
  /** Who added it, as the document records it: `api:{keyId}`, a uid… */
  uploadedBy: string
  /** More document fields, written after `uploadedBy` (an audio file's rights). */
  extraFields?: Record<string, unknown>
}): Promise<MediaIngestResult> {
  const { org, orgId, scope, scopeRef, prepared } = input
  const { fileName, contentType, buffer, contentSha256, contentHash, original } = prepared

  const uploadedKeys = uploadedOriginalQuarantineKeys(original)
  const quarantine =
    (await getMediaQuarantine({ contentSha256, contentHash })) ??
    (uploadedKeys ? await getMediaQuarantine(uploadedKeys) : null)
  if (quarantine) {
    return refusal(451, 'media_quarantined', 'This file has been removed and cannot be uploaded')
  }

  // Video and document uploads are a paid capability; images are not.
  if (requiresFileUploadEntitlement(contentType) && !checkEntitlement(org, 'videoMedia')) {
    return refusal(403, 'media_type_plan', 'Video and file uploads require a Pro plan')
  }

  const band = await resolveOrgMediaBand({
    firestore: input.firestore,
    orgId,
    org: org as never,
    currentHostId: scope.collection === 'hosts' ? scope.hostId : null,
  })
  const gate = mediaStorageGate({
    org: org as never,
    // Includes the incoming file, with the `Math.ceil(x) - 1` convention
    // (AGL-471) the console's ingress routes hand the helper.
    usedMb: (band.usedBytes + buffer.length) / (1024 * 1024),
    allowanceMb: band.allowanceMb,
    billsOverage: scopeBillsStorageOverage(scope.collection),
  })
  if (!gate.allowed) {
    return refusal(403, 'storage_quota', gate.error ?? `Storage limit reached (${gate.limitMb} MB)`)
  }

  const mediaId = createResourceUid()
  const token = randomUUID()
  const folderId = input.folderId ? String(input.folderId).slice(0, 64) : null
  const folderPath = await folderStoragePath(scopeRef, folderId)
  // The object lives INSIDE its folder's Storage prefix, so the bucket tree
  // mirrors the library tree.
  const objectPath = `${scope.base}/media/` + (folderPath ? `${folderPath}/` : '') + mediaId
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
  const isPrivate = input.isPrivate === true
  const cdnAllowed = checkEntitlement(org, 'mediaCdn') && !isPrivate
  const variants = cdnAllowed
    ? await generateMediaVariants({
        buffer,
        contentType,
        sourceWidth: (dimensions as { width?: number }).width,
        objectPath,
        // The display copy too (AGL-3486): none for an original that is
        // already the optimized file.
        display: mediaOriginalWantsDisplayCopy(original.optimizedFrom),
        saveVariant: async (path, bytes, type) => {
          await bucket.file(path).save(bytes, { contentType: type })
        },
      }).catch(() => null)
    : null
  // What the file carries inside itself (AGL-3339): time-boxed, never a refusal.
  const embeddedMetadata = await embeddedMetadataAtIngress({
    contentType,
    bytes: new Uint8Array(buffer),
    contentSha256,
  })
  const alt = input.alt ? String(input.alt).slice(0, 500) : ''
  const cdn = { billing: org as never, cdnScope: scope.cdnScope, mediaId, isPrivate }

  await scopeRef.collection('media').doc(mediaId).create({
    fileName,
    contentType,
    sizeBytes: buffer.length,
    url: downloadUrl,
    storagePath: objectPath,
    folderId,
    ...dimensions,
    ...(input.alt ? { alt } : {}),
    // What the console library filters and searches by (AGL-3327).
    ...mediaFilterKeys({
      fileName,
      contentType,
      alt,
      ...dimensions,
      embeddedMetadata,
      contentSha256,
    }),
    contentHash,
    contentSha256,
    ...(original.optimizedFrom ? { optimizedFrom: original.optimizedFrom } : {}),
    ...(variants ? mediaVariantDocFields(variants) : { variants: [] }),
    ...(embeddedMetadata ? { embeddedMetadata } : {}),
    ...(prepared.svgRemoved?.length ? { svgSanitized: prepared.svgRemoved } : {}),
    // The org library is shared across sites, so a file written there needs
    // a scope token or it matches no scoped read (AGL-1044).
    ...(scope.collection === 'orgs'
      ? { visibleTo: defaultScopeForNewResource({ hostId: null }) }
      : {}),
    // Stable, mediaId-keyed CDN URL (AGL-829). The helper applies the
    // plan-and-private rule itself, and never writes a delete sentinel into
    // a create.
    ...mediaCdnPathCreateField(cdn),
    ...(isPrivate ? { private: true } : {}),
    uploadedBy: input.uploadedBy,
    ...(input.extraFields ?? {}),
    createdAt: Timestamp.now(),
  })

  // The billed counter, LAST and by increment, excluding generated variant
  // bytes, so ingress and `report-usage` describe one number.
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
  // A video goes to the delivery provider after the response (AGL-2824).
  // Nothing runs without a provider.
  scheduleMediaDeliveryCopies({
    scope: { collection: scope.collection, scopeId: scopeRef.id, orgId, scopeRef },
    mediaId,
    contentType,
  })

  return {
    ok: true,
    mediaId,
    url: downloadUrl,
    ...mediaCdnPathCreateField(cdn),
    storagePath: objectPath,
    contentType,
    sizeBytes: buffer.length,
  }
}

/**
 * Adds one file to a site's or the org's media library, exactly as the v1
 * API's `POST /v1/media` does for the same bytes (AGL-4265).
 *
 * Audio and video are refused here (415): audio needs a person's rights
 * confirmation and video ingress sits behind a release flag, and both are
 * asked by the routes that take them — call {@link prepareMediaIngest} and
 * {@link commitMediaIngest} from there instead.
 *
 * `optimize` is the compression decision. Left out, it follows the
 * workspace's "Compress images on upload"; `false` stores the bytes as they
 * came, so pass it only where the person behind the call may upload without
 * compression.
 */
export async function addMediaToLibrary(input: {
  firestore: FirebaseFirestore.Firestore
  org: Partial<AglynOrganization>
  orgId: string
  scope: MediaIngestScope
  scopeRef: FirebaseFirestore.DocumentReference
  bytes: Buffer
  contentType: string
  fileName: string
  alt?: string | null
  folderId?: string | null
  isPrivate?: boolean
  uploadedBy: string
  optimize?: boolean
}): Promise<MediaIngestResult> {
  const fileName = String(input.fileName ?? 'upload').slice(0, 200)
  const contentType = normalizeUploadContentType(input.contentType, fileName)
  if (isAudioUploadType(contentType) || isVideoUploadType(contentType)) {
    return refusal(
      415,
      'unsupported_media_type',
      'Audio and video files are added through the media library or the API',
    )
  }
  const prepared = await prepareMediaIngest({
    orgId: input.orgId,
    bytes: input.bytes,
    contentType,
    fileName,
    optimize:
      input.optimize ??
      (await resolveUploadCompression({
        org: input.org,
        requested: undefined,
        mayUploadUncompressed: async () => false,
      })),
  })
  if (isMediaIngestRefusal(prepared)) return prepared
  return commitMediaIngest({
    firestore: input.firestore,
    org: input.org,
    orgId: input.orgId,
    scope: input.scope,
    scopeRef: input.scopeRef,
    prepared,
    alt: input.alt,
    folderId: input.folderId,
    isPrivate: input.isPrivate,
    uploadedBy: input.uploadedBy,
  })
}

/**
 * Whether a result is a refusal. A guard rather than `!result.ok`, which
 * narrows nothing in the projects built without `strictNullChecks`.
 */
export function isMediaIngestRefusal(
  result: MediaIngestResult | PreparedMediaIngest,
): result is MediaIngestRefusal {
  return result.ok === false
}

function refusal(
  status: MediaIngestRefusal['status'],
  code: string,
  message: string,
): MediaIngestRefusal {
  return { ok: false, status, code, message }
}
