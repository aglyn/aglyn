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
  Bytes,
  type Firestore,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore'

import {
  type ProcessableNodes,
  VERSION_DRAFT_COLLECTION,
  VERSION_DRAFT_DOC_ID,
  decodeStoredNodes,
  encodeStoredNodes,
} from '@aglyn/aglyn'
import { getAuth } from 'firebase/auth'
import type { BesignerDraftIds } from './besigner-draft-store'

/**
 * THE WORKING DRAFT — server-side, shared, one per version (AGL-1152).
 *
 * ## Why this exists alongside the local store
 *
 * `besigner-draft-store` is a crash net: it holds keystrokes that were never
 * saved, in this browser, and dies the moment a save succeeds. That is still
 * exactly what it should be, and nothing here changes it.
 *
 * This is the other thing asked for, and it is genuinely different: the
 * draft was originally only to save lost work, but now it is becoming a
 * working document and we want to save the working document as we make changes
 * and then publish after we are all done. So a draft here is written
 * DELIBERATELY, survives the browser, and lives until it is published.
 *
 * ## Why it is not a free version history
 *
 * The same line AGL-1256 drew still holds, and this stays on the safe side of
 * it for a structural reason rather than a promise: the document id is the
 * constant {@link DRAFT_DOC_ID}. There is no second name to write, so there is
 * no list to browse, nothing to name and nothing to choose between — you
 * cannot have more than one. Versions remain the paid feature: many of them,
 * restore points, scheduled release, variants, review cycles.
 *
 * ## Why a subcollection and not a field on the version
 *
 * The tenant reads version documents to render. A draft held as a field on one
 * would be shipped to every render of that page and billed on every read of
 * that document, to serve a value the tenant must never show. As its own
 * document it is read only by an editor that opens it, and it gets its own 1MB
 * budget rather than halving the target's.
 *
 * ## Compressed at rest, like the document it shadows
 *
 * A draft holds the WHOLE working tree, so it is the same size as the version
 * it sits beside — and that version is msgpack. Stored as a plain Firestore
 * map instead, the same tree costs about 1.4x as many bytes, which spends the
 * budget above on encoding rather than on content: the largest page on the
 * platform is 574,865 bytes as msgpack and 839,226 as a map, so its draft ran
 * at 80% of the ceiling while the version sat at 55%.
 *
 * That gap also blinded the guard meant to catch it. `measureNodeMap` sizes a
 * tree with the msgpack encoder — correctly, for the documents that use it —
 * so the editor's near-limit warning read the version's 55% for a draft write
 * that was actually at 80%, and the first thing an author would have learned
 * about the ceiling is a save that stopped working.
 *
 * ## Co-editing
 *
 * There is ONE draft per target, not one per person, which is what makes it
 * work with the live mirror rather than against it: the mirror carries
 * in-flight keystrokes between people in the room, and a draft save promotes
 * that shared state to something durable that everyone in the room — and
 * anyone who joins later, from any browser — loads next. That is why saving a
 * draft clears the mirror exactly as saving the document does: Firestore has
 * become authoritative again, and replaying the mirror over it would re-apply
 * edits the draft already contains.
 */

/**
 * The only id a draft may have. One per version, by construction. Read from
 * the core, which an AI edit job writes the same draft through (AGL-4116).
 */
export const DRAFT_DOC_ID = VERSION_DRAFT_DOC_ID

export interface BesignerServerDraft {
  nodes: ProcessableNodes
  /**
   * The stored document's version stamp when this draft was taken. What lets
   * the editor say "someone published since you started" honestly rather than
   * silently overwriting them (AGL-674).
   */
  baseStamp: string | null
  /** Who last wrote it — a shared draft needs to say whose work it holds. */
  updatedByUid: string | null
  updatedByEmail: string | null
}

/**
 * A draft as the store hands it back: what was written, plus WHEN.
 *
 * The time is the server's stamp, not the reader's clock. It is what the
 * editor tells an author about the draft's age, and a draft saved yesterday
 * that is described as "less than a minute ago" reads as work somebody is
 * doing right now — the one thing a stranded draft is not (AGL-2868).
 */
export interface StoredServerDraft extends BesignerServerDraft {
  /** Epoch milliseconds of the last write, or null when the document carries no stamp. */
  updatedAt: number | null
}

/**
 * Epoch milliseconds from a stored stamp — a Firestore `Timestamp`, or its
 * `{ seconds, nanoseconds }` shape once it has crossed a serialization — or
 * null for anything else. Null is an honest "not known", which the banner
 * renders by not naming an age at all.
 */
function stampMillis(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null
  const stamp = value as {
    toMillis?: () => number
    seconds?: number
    nanoseconds?: number
  }
  if (typeof stamp.toMillis === 'function') {
    try {
      const millis = stamp.toMillis()
      return Number.isFinite(millis) ? millis : null
    } catch {
      return null
    }
  }
  if (typeof stamp.seconds === 'number' && Number.isFinite(stamp.seconds)) {
    return stamp.seconds * 1000 + Math.floor((stamp.nanoseconds ?? 0) / 1e6)
  }
  return null
}

/**
 * `screen` → `screens`. The kinds that have no versioned subcollection get no
 * draft: a template IS its document, so there is nothing for a draft to sit
 * beside, and returning null here is what keeps callers from inventing a path.
 */
const COLLECTION_OF: Partial<Record<BesignerDraftIds['kind'], string>> = {
  screen: 'screens',
  layout: 'layouts',
  component: 'components',
  form: 'forms',
}

/**
 * The draft's document, or null when this target cannot hold one — no host
 * scope, no version, or a kind with no versions. Null is a supported answer
 * and every caller treats it as "no draft here", never as an error.
 */
export function serverDraftRef(firestore: Firestore, ids: BesignerDraftIds) {
  const collection = COLLECTION_OF[ids.kind]
  if (!collection || !ids.scope || ids.scope === 'platform') return null
  if (!ids.docId || !ids.versionId) return null
  return doc(
    firestore,
    'hosts',
    ids.scope,
    collection,
    ids.docId,
    'versions',
    ids.versionId,
    VERSION_DRAFT_COLLECTION,
    DRAFT_DOC_ID,
  )
}

/**
 * Writes the working draft. Resolves false rather than throwing when the
 * target cannot hold one, so a caller does not have to re-derive that.
 */
/**
 * What a draft save did.
 *
 * `unchanged` is a SUCCESS, not a failure: the draft already holds this tree.
 * Distinguished from `written` because the two deserve different words on
 * screen — "Draft saved" said four times over an untouched document is how a
 * reader stops believing the message (AGL-1483).
 */
export type ServerDraftWrite = 'written' | 'unchanged' | 'failed'

/**
 * The tree last written to each draft, by path.
 *
 * Module scope, so all three editors get the check without repeating it, and
 * so it survives a re-render rather than a mount.
 *
 * A LOCAL baseline, deliberately, where `handleSave` insists on comparing
 * against the stored document. The two are guarding opposite mistakes.
 * `handleSave` must never skip a write that is needed, so a baseline that
 * lies would lose work and it re-reads to be sure. Here a stale baseline
 * only ever causes an extra identical write, which costs one document and
 * changes nothing — while reading the draft back on every click would cost a
 * Firestore read per click for a check nothing depends on.
 */
const lastWritten = new Map<string, string>()

/** `{ updatedBy, updatedVia: null }` for the signed-in person, else the named author. */
function draftWriter(firestore: Firestore, author: string | null | undefined): { updatedBy?: string; updatedVia: null } {
  let uid: string | null = null
  try {
    uid = getAuth(firestore.app).currentUser?.uid ?? null
  } catch {
    uid = null
  }
  const by = uid ?? author ?? null
  return by ? { updatedBy: by, updatedVia: null } : { updatedVia: null }
}

export async function writeServerDraft(
  firestore: Firestore,
  ids: BesignerDraftIds,
  draft: BesignerServerDraft,
): Promise<ServerDraftWrite> {
  const ref = serverDraftRef(firestore, ids)
  if (!ref) return 'failed'
  // Keyed on the whole payload, not just the nodes: a draft carries the base
  // stamp it was taken against, and one taken against a newer document is a
  // different draft even when the tree is identical.
  const fingerprint = JSON.stringify([
    draft.nodes,
    draft.baseStamp ?? null,
    draft.updatedByUid ?? null,
  ])
  if (lastWritten.get(ref.path) === fingerprint) return 'unchanged'
  // Compressed at rest, matching the version this shadows. `nodes` is taken
  // out of the spread rather than overwritten after it, so the plain tree can
  // never reach the write through a future edit that reorders these keys.
  const { nodes, ...rest } = draft
  const packed = encodeStoredNodes(nodes)
  // Not `merge`: a draft is the whole working tree, and merging a smaller
  // tree into a larger one would leave nodes from a previous save behind —
  // the shape of AGL-1445, where a partial write resurrects deleted content.
  await setDoc(ref, {
    ...rest,
    // `Bytes` is what the client SDK accepts for a bytes field;
    // `encodeStoredNodes` returns a bare array so it can stay Firestore-free.
    ...(packed ? { nodes: Bytes.fromUint8Array(packed) } : {}),
    // The writer as the rules know it: the signed-in uid, whoever the caller
    // named as the author (see `content-write-stamp`).
    ...draftWriter(firestore, draft.updatedByUid),
    updatedAt: serverTimestamp(),
  })
  lastWritten.set(ref.path, fingerprint)
  return 'written'
}

export async function readServerDraft(
  firestore: Firestore,
  ids: BesignerDraftIds,
): Promise<StoredServerDraft | null> {
  const ref = serverDraftRef(firestore, ids)
  if (!ref) return null
  const snapshot = await getDoc(ref)
  if (!snapshot.exists()) return null
  // `estimate`: a draft this browser wrote a moment ago can still have its
  // `serverTimestamp` pending, and the local estimate of it is a truer age
  // than none.
  const data = snapshot.data({ serverTimestamps: 'estimate' }) as Partial<
    BesignerServerDraft & { updatedAt: unknown }
  >
  // BOTH stored forms, permanently. Drafts written before compression are
  // plain maps and nothing migrates them, so a reader that understood only
  // bytes would find no tree and report the draft absent — offering an author
  // nothing where their unpublished work actually is. `decodeStoredNodes`
  // returns a plain map unchanged, so one call covers both.
  const nodes = decodeStoredNodes<ProcessableNodes>(data?.nodes)
  // A draft with no tree is not a draft. Guarding here rather than at the call
  // site because a half-written document should read as absent, not as an
  // empty canvas someone is about to publish over their page.
  if (!nodes) return null
  return {
    nodes,
    baseStamp: data.baseStamp ?? null,
    updatedByUid: data.updatedByUid ?? null,
    updatedByEmail: data.updatedByEmail ?? null,
    updatedAt: stampMillis(data.updatedAt),
  }
}

/**
 * Clears the working draft. Called when it has been PUBLISHED — the work is in
 * the document now, so a draft that outlived it would offer to restore the
 * state the author just moved past.
 */
export async function clearServerDraft(
  firestore: Firestore,
  ids: BesignerDraftIds,
): Promise<void> {
  const ref = serverDraftRef(firestore, ids)
  if (!ref) return
  // Forget the fingerprint with the draft. Otherwise the next save of the
  // same tree — a publish, then an undo back to it — would report itself
  // unchanged against a draft that no longer exists.
  lastWritten.delete(ref.path)
  // Best effort: a publish that succeeded must not report failure because the
  // tidy-up afterwards did. A stale draft is offered, not applied.
  await deleteDoc(ref).catch(() => undefined)
}
