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
  bytesReader,
  readMediaEmbeddedMetadata,
  writeMediaEmbeddedMetadata,
} from '@aglyn/aglyn/server'
import {
  isCanonicalEmbeddedKey,
  MEDIA_EMBEDDED_CATALOG,
  type MediaEmbeddedMetadata,
  type MediaEmbeddedPatch,
} from '@aglyn/aglyn/app-utils/media-embedded-fields'
import { MEDIA_DELIVERY_MAX_EDGE } from '@aglyn/aglyn/app-utils/media-ref'
import { createHash } from 'crypto'
import type { Sharp, SharpOptions } from 'sharp'
import { quarantinedUploadRefusal } from './media-quarantine'
import {
  encodeMediaRaster,
  loadSharp,
  MEDIA_DISPLAY_TYPES,
  MEDIA_VARIANT_SOURCE_MAX_BYTES,
} from './media-variants'

/**
 * The stored original of an uploaded image is the optimized file (AGL-4259), not the
 * upload byte for byte.
 *
 * ## Why the original is no longer kept as uploaded
 *
 * AGL-3486 optimized what the CDN DELIVERS — WebP widths, and a display copy
 * for an original that was oversized, carried EXIF or leaned on an EXIF
 * rotation — and kept the original exactly as uploaded beside them, for
 * Download file and the image editor. That left storage, which is what a
 * workspace's quota and overage bill are measured on, paying for the
 * heaviest copy of every picture, and for a picture that needed a display
 * copy, paying for two full-size copies. And because a display copy was only
 * made for those three reasons, a plain 1258x1865 screenshot JPEG was stored
 * at 511 KB and served on its bare URL at 511 KB, when the same pixels at
 * mozjpeg quality 82 are 351 KB.
 *
 * Nothing on a page can show more than the original now holds: the CDN never
 * delivers beyond {@link MEDIA_DELIVERY_MAX_EDGE}, so pixels above it were
 * reachable only through Download file. They are not worth a workspace's
 * storage band, so the stored original stops there too.
 *
 * ## What is stored
 *
 * {@link encodeMediaRaster} — the display copy's own encoder, so the two can
 * never disagree — applied to the upload: upright, long edge at most
 * {@link MEDIA_ORIGINAL_MAX_EDGE}, JPEG and WebP at quality
 * `MEDIA_DISPLAY_QUALITY` (82), PNG lossless at maximum compression. Same
 * format, so nothing that could read the upload loses the ability to read
 * the stored file.
 *
 * ## The details inside the file
 *
 * The encoder writes no EXIF, XMP or IPTC, which is what removes a phone
 * photo's GPS position and its camera's serial numbers. The details a person
 * edits in the Details drawer (AGL-3331) — title, description, keywords,
 * creator, copyright, credit, date taken, camera — are read from the upload
 * FIRST and written back into the optimized file, through the same writer the
 * drawer saves with. So the file still says who owns it, the drawer reads the
 * stored file truthfully, and an edit saved there lands in a file that has
 * the rest of its details. The GPS position is the one editable detail never
 * carried: removing it is the privacy half of AGL-3486, and it is a
 * remove-only field in the drawer anyway. Purely technical readings
 * (exposure, ISO, encoder) are not carried; nothing can edit them and they
 * describe the upload, not this file.
 *
 * ## Never larger, never a failure
 *
 * The optimized file replaces the upload only when it is SMALLER. One that is
 * not — an already well-compressed JPEG, a tiny icon — is stored as uploaded,
 * and the display copy still covers its delivery exactly as before. Any error
 * is reported and the upload is stored as it came: optimizing is a saving,
 * and an upload must never fail for it.
 */

/** The shape of `sharp`'s default export. */
type SharpFactory = (input?: Buffer, options?: SharpOptions) => Sharp

/**
 * The longest edge an image is STORED at: the CDN's own delivery edge
 * ({@link MEDIA_DELIVERY_MAX_EDGE}, 2560), which tops the `?w=` ladder and
 * fills a 1280-CSS-pixel slot at DPR 2 — a full-bleed hero on a laptop, or
 * a half-width image on a 2560 desktop. Above it nothing is ever served, so
 * an original stored larger is bytes the workspace pays for and no page
 * shows. Sharing the constant also means an optimized original never needs
 * a display copy for its size.
 */
export const MEDIA_ORIGINAL_MAX_EDGE = MEDIA_DELIVERY_MAX_EDGE

/** Formats optimized at upload: the display copy's own set. */
export const MEDIA_ORIGINAL_TYPES = MEDIA_DISPLAY_TYPES

/**
 * Recorded on the media document as `optimizedFrom` when the stored file is
 * the optimized one: what was actually uploaded, so "how much did this save"
 * is a read and not an estimate.
 */
export interface MediaOriginalOptimizedFrom {
  sizeBytes: number
  width: number
  height: number
}

/** The media document field {@link MediaOriginalOptimizedFrom} is stored in. */
export const MEDIA_ORIGINAL_OPTIMIZED_FIELD = 'optimizedFrom'

/**
 * Whether an asset still wants an AGL-3486 display copy beside its stored
 * original — false once the original is the optimized file.
 *
 * The display copy exists to serve an upright, stripped, edge-capped stand-in
 * for an original that is none of those. An optimized original is all three:
 * the one block left in it is the XMP its editable details were carried into
 * (creator, copyright, caption), which belongs on the delivered file. Making
 * a copy anyway would store the same picture twice — the cost this module
 * removes. An original stored as uploaded (the optimized file was not
 * smaller) keeps the display copy exactly as before.
 */
export function mediaOriginalWantsDisplayCopy(optimizedFrom: unknown): boolean {
  return !optimizedFrom
}

export interface MediaOriginalOutcome {
  /** The bytes to store: the optimized file, or the upload unchanged. */
  buffer: Buffer
  /** Set only when {@link buffer} is the optimized file. */
  optimizedFrom?: MediaOriginalOptimizedFrom
  /**
   * The SHA-256 of the bytes as uploaded, when they are not what is stored.
   * Never written to the document; see
   * {@link quarantinedUploadedOriginalRefusal}.
   */
  uploadedSha256?: string
  /** The stored file's dimensions, when it is the optimized file. */
  width?: number
  height?: number
  /**
   * Present only when optimizing was attempted and failed. The upload is
   * stored unchanged, so this is a lost saving, never a lost upload.
   */
  error?: string
}

/**
 * The drawer-editable details of an upload, as a patch the writer can put
 * back into the optimized file. Canonical keys only — an "other" key names a
 * block of the ORIGINAL file the writer refuses to create — and never GPS.
 */
export function embeddedCarryPatch(
  record: MediaEmbeddedMetadata | null | undefined,
): MediaEmbeddedPatch {
  const patch: MediaEmbeddedPatch = {}
  for (const field of record?.fields ?? []) {
    if (!field.editable || !isCanonicalEmbeddedKey(field.key)) continue
    const entry = MEDIA_EMBEDDED_CATALOG[field.key] as { removeOnly?: boolean }
    if (entry.removeOnly) continue
    if (Array.isArray(field.values)) {
      if (field.values.length) patch[field.key] = [...field.values]
    } else if (field.value) {
      patch[field.key] = field.value
    }
  }
  return patch
}

/** Error text kept short — it is logged, and may be stored. */
function describe(error: unknown): string {
  const text =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'unknown')
  return text.slice(0, 300)
}

/**
 * Optimize an uploaded image before it is stored (see the module note).
 *
 * Every upload path calls this with the bytes it is about to store and
 * stores what it returns: `/api/media/upload`, the signed upload's finalize,
 * both legs of replace, the v1 API and `core.media-ingest`. The size the
 * quota gate checks, the counters add and the document records is the
 * RETURNED buffer's, so a workspace is billed for what it stores.
 *
 * Not for an animated image (its frames would be flattened), a format
 * outside {@link MEDIA_ORIGINAL_TYPES}, or anything that is not an image:
 * those come back unchanged with no error, because there was nothing to do.
 */
export async function optimizeMediaOriginal(options: {
  buffer: Buffer
  contentType: string
  /**
   * The upload's compression decision (`resolveUploadCompression`). `false`
   * stores the upload exactly as it came, with no `optimizedFrom`, so the
   * display copy covers its delivery as it did before. Default `true`.
   */
  enabled?: boolean
  /** Injected by specs; resolved with `loadSharp` otherwise. */
  sharp?: SharpFactory
}): Promise<MediaOriginalOutcome> {
  const { buffer, contentType } = options
  if (options.enabled === false) return { buffer }
  if (!MEDIA_ORIGINAL_TYPES.has(contentType) || !buffer.length) return { buffer }
  try {
    const sharp = options.sharp ?? (await loadSharp())
    const metadata = await sharp(buffer).metadata()
    if ((metadata.pages ?? 1) > 1) return { buffer }
    const encoded = await encodeMediaRaster(sharp, buffer, contentType, metadata)

    let bytes = encoded.bytes
    const carried = embeddedCarryPatch(
      await readMediaEmbeddedMetadata({
        contentType,
        reader: bytesReader(new Uint8Array(buffer)),
      }).catch(() => null),
    )
    if (Object.keys(carried).length) {
      try {
        const written = writeMediaEmbeddedMetadata({
          contentType,
          bytes: new Uint8Array(bytes),
          patch: carried,
        })
        bytes = Buffer.from(written.buffer, written.byteOffset, written.byteLength)
      } catch (error) {
        // The pixels are still worth storing. The file is stored without its
        // details, and the drawer reads it as it is.
        console.warn('media original: details could not be carried over', describe(error))
      }
    }

    if (bytes.length >= buffer.length) return { buffer }
    return {
      buffer: bytes,
      uploadedSha256: createHash('sha256').update(new Uint8Array(buffer)).digest('hex'),
      width: encoded.width,
      height: encoded.height,
      optimizedFrom: {
        sizeBytes: buffer.length,
        // Upright, as the person saw it: a quarter-turn EXIF flag swaps them.
        width: metadata.autoOrient?.width ?? metadata.width ?? 0,
        height: metadata.autoOrient?.height ?? metadata.height ?? 0,
      },
    }
  } catch (error) {
    console.error('media original optimization failed', error)
    return { buffer, error: describe(error) }
  }
}

/**
 * {@link optimizeMediaOriginal} for an upload that is already in STORAGE —
 * the signed upload's finalize and the signed leg of replace, where the
 * browser PUT the bytes straight to the bucket.
 *
 * Null when there is nothing to do here: a type that is not optimized, a
 * source over {@link MEDIA_VARIANT_SOURCE_MAX_BYTES} (the same ceiling the
 * variant generator fetches to, and the image upload ceiling), or a read that
 * failed — that upload is stored as it came, as before. Otherwise the bytes
 * that were read come back on `buffer` either way, so the caller can digest
 * and generate from them without a second download; only when they are the
 * optimized file has `save` put them in place of the upload.
 */
export async function optimizeStoredMediaOriginal(options: {
  contentType: string
  /** The object's real size, as storage reports it. */
  sizeBytes: number
  readSource: () => Promise<Buffer>
  /** Overwrites the uploaded object with the optimized bytes. */
  save: (bytes: Buffer) => Promise<void>
  /** As on {@link optimizeMediaOriginal}; `false` reads nothing and returns null. */
  enabled?: boolean
  sharp?: SharpFactory
}): Promise<MediaOriginalOutcome | null> {
  if (options.enabled === false) return null
  if (!MEDIA_ORIGINAL_TYPES.has(options.contentType)) return null
  if (!options.sizeBytes || options.sizeBytes > MEDIA_VARIANT_SOURCE_MAX_BYTES) return null
  let source: Buffer
  try {
    source = await options.readSource()
  } catch (error) {
    console.error('media original: source download failed', describe(error))
    return null
  }
  const outcome = await optimizeMediaOriginal({
    buffer: source,
    contentType: options.contentType,
    ...(options.sharp ? { sharp: options.sharp } : {}),
  })
  if (!outcome.optimizedFrom) return outcome
  try {
    await options.save(outcome.buffer)
  } catch (error) {
    // The upload is still in place, unchanged: report it as stored as it came.
    console.error('media original: optimized save failed', describe(error))
    return { buffer: source, error: `optimized save failed — ${describe(error)}` }
  }
  return outcome
}

/**
 * The quarantine check for the bytes as UPLOADED, when they are not what is
 * stored (AGL-1613 keys the deny list by digest).
 *
 * Every route already checks the digest of what it stores. Before originals
 * were optimized that was also the digest of what was uploaded; now it is
 * not, so a file taken down while it was stored as uploaded would come back
 * under a new digest if only the stored one were checked. Null when the
 * upload was stored unchanged, which the route's own check already covers.
 */
export async function quarantinedUploadedOriginalRefusal(
  outcome: Pick<MediaOriginalOutcome, 'uploadedSha256'>,
): Promise<Response | null> {
  const keys = uploadedOriginalQuarantineKeys(outcome)
  return keys ? quarantinedUploadRefusal(keys) : null
}

/**
 * The deny-list keys of the bytes as uploaded, for a caller that consults
 * the list itself — the same keys the direct upload route stores.
 */
export function uploadedOriginalQuarantineKeys(
  outcome: Pick<MediaOriginalOutcome, 'uploadedSha256'>,
): { contentSha256: string; contentHash: string } | null {
  if (!outcome.uploadedSha256) return null
  return {
    contentSha256: outcome.uploadedSha256,
    contentHash: outcome.uploadedSha256.slice(0, 16),
  }
}
