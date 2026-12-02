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
 * Whether an upload's image is stored compressed (AGL-4259): the one rule
 * every upload door, the console's switch and the settings card read.
 *
 * Compressing is the default and the cheap direction, so anyone may ask for
 * it. Storing an image uncompressed costs the workspace storage, so it is a
 * permission, never a role: `org.uploadUncompressedMedia` ("Upload images
 * without compression"), which the Owner and Admin presets hold and a custom
 * role or a member's own permissions can grant or take away.
 */

/** The org document field: absent or `true` = compress, `false` = store as uploaded. */
export const MEDIA_COMPRESS_ON_UPLOAD_FIELD = 'compressImagesOnUpload'

/** The permission that lets a member store an image uncompressed. */
export const MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION = 'org.uploadUncompressedMedia'

/** The workspace setting: on unless an authorized member turned it off. */
export function compressesImagesOnUpload(
  org: { compressImagesOnUpload?: unknown } | null | undefined,
): boolean {
  return org?.compressImagesOnUpload !== false
}

/**
 * The decision for one upload, made on the server.
 *
 * - `requested === true`: compressed. Anyone may ask for the cheaper file.
 * - `requested === false`: stored as uploaded only when `mayUploadUncompressed`
 *   answers yes. From anyone else the flag is IGNORED and the workspace
 *   setting decides, so an upload never fails over it.
 * - anything else: the workspace setting.
 *
 * `mayUploadUncompressed` is asked only when it can change the answer, so a
 * door that never receives `false` never spends the permission read.
 */
export async function resolveUploadCompression(options: {
  org: { compressImagesOnUpload?: unknown } | null | undefined
  requested: unknown
  mayUploadUncompressed: () => Promise<boolean>
}): Promise<boolean> {
  const workspace = compressesImagesOnUpload(options.org)
  if (options.requested === true) return true
  if (options.requested === false && workspace) {
    return !(await options.mayUploadUncompressed().catch(() => false))
  }
  return workspace
}
