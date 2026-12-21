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
  isTrackedContentPath,
  parentPublishStamp,
  versionPublishStamp,
} from '@aglyn/aglyn/app-utils/content-write-stamp'
import { getAuth } from 'firebase/auth'
import {
  type DocumentData,
  type DocumentReference,
  type Firestore,
  serverTimestamp,
  type UpdateData,
  updateDoc,
} from 'firebase/firestore'

/*
 * THE BROWSER'S HALF OF THE CONTENT WRITE STAMP.
 *
 * A browser write to a screen, layout or component (or a version or draft of
 * one) names its writer as the signed-in uid, which is the one value the
 * Firestore rules accept for `updatedBy` there. It is read from the auth
 * instance at the moment of the write rather than threaded through every
 * caller, so a surface added later stamps without knowing it has to.
 */

/** The signed-in uid on `firestore`'s app, or `null` when nobody is signed in. */
export function signedInUid(firestore: Firestore): string | null {
  try {
    return getAuth(firestore.app).currentUser?.uid ?? null
  } catch {
    return null
  }
}

/** `{ updatedBy, updatedVia: null }` for the signed-in person, or `{}` when signed out. */
export function clientEditActor(firestore: Firestore): { updatedBy?: string; updatedVia?: null } {
  const uid = signedInUid(firestore)
  return uid ? { updatedBy: uid, updatedVia: null } : {}
}

/**
 * The actor fields a write to `path` carries: the edit actor for a tracked
 * content document, nothing for any other path.
 */
export function clientEditActorForPath(
  firestore: Firestore,
  path: string,
): { updatedBy?: string; updatedVia?: null } {
  return isTrackedContentPath(path) ? clientEditActor(firestore) : {}
}

/** What a browser publish writes on the version that went live: edit + publish stamps. */
export function clientVersionPublishFields(firestore: Firestore): Record<string, unknown> {
  const uid = signedInUid(firestore)
  if (!uid) return {}
  return { updatedBy: uid, updatedVia: null, ...versionPublishStamp({ uid }, serverTimestamp()) }
}

/** What a browser publish writes on the screen, layout or component: edit + publish stamps. */
export function clientParentPublishFields(firestore: Firestore): Record<string, unknown> {
  const uid = signedInUid(firestore)
  if (!uid) return {}
  return { updatedBy: uid, updatedVia: null, ...parentPublishStamp({ uid }, serverTimestamp()) }
}

/**
 * `data` with the writer added when `ref` is a tracked content document.
 * For a write staged into a batch or transaction by hand.
 */
export function withContentActor<D extends object>(ref: DocumentReference<unknown>, data: D): D {
  return { ...data, ...clientEditActorForPath(ref.firestore, ref.path) }
}

/**
 * `updateDoc` that names its writer on a tracked content document (a screen,
 * layout or component, or a version or draft of one), which the rules refuse
 * without it. Any other path is written exactly as `updateDoc` writes it.
 */
export function updateContentDoc(
  ref: DocumentReference<unknown>,
  data: UpdateData<DocumentData>,
): Promise<void> {
  return updateDoc(ref as DocumentReference<DocumentData>, withContentActor(ref, data as object) as UpdateData<DocumentData>)
}

/**
 * Records who published: the publish stamp on the screen, layout or component
 * and on the version that went live.
 *
 * Neither write moves `updatedAt`. The editor's concurrent-edit guard
 * compares a version's `updatedAt` with the stamp it loaded, so a publish
 * that restamped it would read as somebody else's save on the next one.
 *
 * Best effort by design, like the activity row the publish also writes: the
 * publish has already happened by the time this runs, and a failure here
 * must not report it as failed. A rejection is logged, not thrown.
 */
export async function recordClientPublish(refs: {
  parent: DocumentReference<unknown>
  version?: DocumentReference<unknown> | null
}): Promise<void> {
  const firestore = refs.parent.firestore
  // Each write wrapped so one that throws before it returns a promise is
  // reported like one that rejects, never as the publish failing.
  const write = async (ref: DocumentReference<unknown>, data: Record<string, unknown>) =>
    updateDoc(ref as DocumentReference<DocumentData>, data)
  const writes: Promise<void>[] = [write(refs.parent, clientParentPublishFields(firestore))]
  if (refs.version) writes.push(write(refs.version, clientVersionPublishFields(firestore)))
  const results = await Promise.allSettled(writes)
  for (const result of results) {
    if (result.status === 'rejected') {
      console.warn('[publish] who published could not be recorded', result.reason)
    }
  }
}
