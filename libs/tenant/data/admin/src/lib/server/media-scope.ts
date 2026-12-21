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
 * Where a new asset lands in a media library and the CDN field it is written
 * with (AGL-4265): the parts of the console's media scope that adding a file
 * needs, here so code outside the console adds one the same way.
 */
import { checkEntitlement } from '@aglyn/aglyn/server'
import { firebaseAdmin } from './firebase-admin'

/** Folder names become real Storage path segments — keep them tame. */
export function sanitizeFolderSegment(name: unknown): string {
  return (
    String(name ?? '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'folder'
  )
}

/**
 * Materialized Storage path for a folder (AGL: real folders): walks the
 * mediaFolders parent chain and joins sanitized names. Empty string for
 * root/unknown folders — a stale id files the asset at the root.
 */
export async function folderStoragePath(
  scopeRef: FirebaseFirestore.DocumentReference,
  folderId: string | null,
): Promise<string> {
  const segments: string[] = []
  let current: string | null = folderId
  for (let depth = 0; depth < 6 && current; depth += 1) {
    const snapshot = await scopeRef
      .collection('mediaFolders')
      .doc(current)
      .get()
    if (!snapshot.exists) break
    segments.unshift(sanitizeFolderSegment(snapshot.get('name')))
    current = (snapshot.get('parentId') as string | null) ?? null
  }
  return segments.join('/')
}

export function mediaCdnPathUpdate(options: {
  /** Org billing doc — `MediaScope.billing`. */
  billing: Record<string, unknown> | undefined
  /** `MediaScope.cdnScope` — `{hostId}` or `org:{orgId}`. */
  cdnScope: string
  mediaId: string
  isPrivate: boolean
}): string | FirebaseFirestore.FieldValue {
  const allowed =
    checkEntitlement(options.billing as never, 'mediaCdn') && !options.isPrivate
  return allowed
    ? `/api/media/cdn/${options.cdnScope}/${options.mediaId}`
    : firebaseAdmin.firestore.FieldValue.delete()
}

/**
 * `cdnPath` for a document being CREATED: the field when the asset gets one,
 * else nothing at all.
 *
 * {@link mediaCdnPathUpdate} answers a delete sentinel when the asset gets no
 * path, which is right for an update and refused by Firestore inside a plain
 * `set()` or `create()` ("FieldValue.delete() must appear at the top-level
 * and can only be used in update() or set() with {merge:true}"). Every ingress
 * route writing a new document spreads this instead, so a private upload, or
 * one on a plan without the CDN, is stored rather than answered with a 500.
 */
export function mediaCdnPathCreateField(
  options: Parameters<typeof mediaCdnPathUpdate>[0],
): { cdnPath?: string } {
  const value = mediaCdnPathUpdate(options)
  return typeof value === 'string' ? { cdnPath: value } : {}
}
