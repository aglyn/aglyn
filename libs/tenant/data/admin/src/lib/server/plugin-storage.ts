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

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  cleanPluginRecordData,
  cleanPluginRecordLine,
  isPluginRecordCollection,
  isPluginRecordId,
  isPluginRecordOwnerKey,
  isPluginRecordPluginId,
  pluginRecordUploadPurpose,
  PLUGIN_RECORDS_COLLECTION,
  PLUGIN_RECORD_LIST_LIMIT,
  PLUGIN_RECORD_MAX_FILES,
  PLUGIN_RECORD_MINE_LIMIT,
  type PluginRecordLine,
  type PluginRecordView,
} from '@aglyn/aglyn/app-utils/plugin-records'
import {
  isVisitorUploadSegment,
  visitorUploadFileView,
  visitorUploadFinalPath,
  VISITOR_UPLOAD_HONEYPOT_FIELD,
  type VisitorUploadFile,
  type VisitorUploadFileView,
  type VisitorUploadScope,
} from '@aglyn/aglyn/app-utils/visitor-upload'
import type { VisitorUploadCaller, VisitorUploadRefusal, VisitorUploadTicket } from './visitor-upload'

/*==========================================
 * THE ROUTES BEHIND A PLUGIN'S RECORDS (AGL-4291).
 *
 * `POST /api/plugin-storage` on a site (the visitor) and in the console (a
 * member), `GET /api/plugin-storage/file` on both. The model, the limits and
 * the client a plugin calls are in `@aglyn/aglyn/app-utils/plugin-records`;
 * this decides who may do what:
 *
 * - every call names a plugin the site runs (`pluginAllowed`): a marketplace
 *   plugin installed and switched on, or a built-in one enabled;
 * - a visitor reads published staff records and the records whose key they
 *   hold, makes records of their own, and changes or deletes only those, and
 *   never one an order holds;
 * - a member who may edit the site reads every record of the plugin, makes
 *   and changes staff records, and deletes any;
 * - a file is read by its record's id and its own, both random, and only
 *   while the record holds it.
 *=========================================*/

/** What the routes need of the upload module. */
export interface PluginStorageUploads {
  mint(input: { scope: VisitorUploadScope; request: unknown; caller: VisitorUploadCaller }): Promise<VisitorUploadTicket | VisitorUploadRefusal>
  finalize(input: { scope: VisitorUploadScope; ticket: unknown; caller: VisitorUploadCaller }): Promise<{ ok: true; file: VisitorUploadFile } | VisitorUploadRefusal>
  remove(path: string): Promise<void>
  removeAll(scope: VisitorUploadScope): Promise<void>
  stream(path: string): NodeJS.ReadableStream
}

export interface PluginStorageDeps {
  firestore(): FirebaseFirestore.Firestore
  uploads(): Promise<PluginStorageUploads>
  /** Whether the site runs this plugin now. */
  pluginAllowed(hostId: string, pluginId: string): Promise<boolean>
  /** Whether a lock on the site stops its files being served, as it stops its media. */
  siteLocked(hostId: string): Promise<boolean>
  now(): number
  /** A record id: random, URL-safe, at least 20 characters. */
  newRecordId(): string
  /** A visitor's key: random, URL-safe, at least 32 characters. */
  newOwnerKey(): string
}

export const defaultPluginStorageIds = {
  newRecordId: () => randomBytes(18).toString('base64url'),
  newOwnerKey: () => randomBytes(32).toString('base64url'),
}

/** Who is calling: a visitor (by address) or a member (by uid, already checked). */
export type PluginStorageCaller = { kind: 'visitor'; ip: string } | { kind: 'member'; uid: string }

/** A route's answer, before it is a `Response`. */
export interface PluginStorageOutcome {
  status: number
  body: Record<string, unknown>
  headers?: Record<string, string>
}

const answer = (body: Record<string, unknown>, status = 200, headers?: Record<string, string>): PluginStorageOutcome => ({
  status,
  body,
  ...(headers ? { headers } : {}),
})

const refuse = (status: number, error: string, code?: string): PluginStorageOutcome =>
  answer({ error, ...(code ? { code } : {}) }, status)

const DOC_ID = /^(?!__.*__$)[^/]{1,128}$/

/** A stored file's entry on its record. */
interface StoredFile {
  name: string
  contentType: string
  size: number
  uploadedAtMs: number
}

/** The record document. */
interface StoredRecord {
  pluginId: string
  collection: string
  staff: boolean
  published: boolean
  data: Record<string, unknown>
  ownerKeyHash?: string
  files?: Record<string, StoredFile>
  line?: PluginRecordLine | null
  lockedAtMs?: number
  lockedBy?: string
  createdAtMs: number
  updatedAtMs: number
  createdBy?: string
  updatedBy?: string
}

export function hashPluginRecordKey(key: string): string {
  return createHash('sha256').update(`plugin-record:${key}`).digest('hex')
}

function keyMatches(stored: unknown, key: unknown): boolean {
  if (typeof stored !== 'string' || !isPluginRecordOwnerKey(key)) return false
  const presented = Buffer.from(hashPluginRecordKey(key))
  const expected = Buffer.from(stored)
  return presented.length === expected.length && timingSafeEqual(presented, expected)
}

function storedFiles(record: StoredRecord): Array<[string, StoredFile]> {
  const files = record.files && typeof record.files === 'object' ? record.files : {}
  return Object.entries(files).filter(
    (entry): entry is [string, StoredFile] =>
      isVisitorUploadSegment(entry[0]) && !!entry[1] && typeof entry[1].name === 'string',
  )
}

/** A record as a page sees it: never its key's hash, nor who wrote it. */
export function pluginRecordView(id: string, record: StoredRecord): PluginRecordView {
  const files: VisitorUploadFileView[] = storedFiles(record)
    .map(([fileId, file]) => ({
      id: fileId,
      name: file.name,
      contentType: String(file.contentType ?? ''),
      size: Number(file.size) || 0,
      uploadedAtMs: Number(file.uploadedAtMs) || 0,
    }))
    .sort((a, b) => a.uploadedAtMs - b.uploadedAtMs)
  return {
    id,
    pluginId: record.pluginId,
    collection: record.collection,
    staff: record.staff === true,
    published: record.published === true,
    locked: typeof record.lockedAtMs === 'number',
    data: record.data && typeof record.data === 'object' ? record.data : {},
    files,
    ...(record.line ? { line: record.line } : {}),
    createdAtMs: Number(record.createdAtMs) || 0,
    updatedAtMs: Number(record.updatedAtMs) || 0,
  }
}

export function pluginRecordRef(
  firestore: FirebaseFirestore.Firestore,
  hostId: string,
  recordId: string,
): FirebaseFirestore.DocumentReference {
  return firestore.collection('hosts').doc(hostId).collection(PLUGIN_RECORDS_COLLECTION).doc(recordId)
}

export function pluginRecordScope(hostId: string, pluginId: string, recordId: string): VisitorUploadScope {
  return { hostId, purpose: pluginRecordUploadPurpose(pluginId), purposeId: recordId }
}

/**
 * Files one record may hold. A staff record (a template a member builds) may
 * hold a picture per colorway of every view, so it gets more room than a
 * shopper's record, which keeps the shared cap (AGL-4301).
 */
export const PLUGIN_STAFF_RECORD_MAX_FILES = 100

function maxFilesFor(record: Pick<StoredRecord, 'staff'>): number {
  return record.staff ? PLUGIN_STAFF_RECORD_MAX_FILES : PLUGIN_RECORD_MAX_FILES
}

/** May this caller change this record? (Reading is wider: see `mayRead`.) */
function mayWrite(caller: PluginStorageCaller, record: StoredRecord, key: unknown): 'yes' | 'locked' | 'no' {
  if (caller.kind === 'member') return record.staff ? 'yes' : 'no'
  if (record.staff || !keyMatches(record.ownerKeyHash, key)) return 'no'
  return typeof record.lockedAtMs === 'number' ? 'locked' : 'yes'
}

function mayRead(caller: PluginStorageCaller, record: StoredRecord, key: unknown): boolean {
  if (caller.kind === 'member') return true
  if (record.staff) return record.published === true
  return keyMatches(record.ownerKeyHash, key)
}

const LOCKED = 'This one is on an order now, so it can’t be changed. Make a copy to change it.'
const UNKNOWN = 'That is no longer here.'

/**
 * One call to the records route. The route has checked the caller before
 * this: the site's gates for a visitor, the member's site key for a member.
 */
export async function handlePluginStorage(
  deps: PluginStorageDeps,
  body: Record<string, unknown>,
  caller: PluginStorageCaller,
): Promise<PluginStorageOutcome> {
  // A person never fills the honeypot; a bot that did learns nothing.
  const honeypot = body[VISITOR_UPLOAD_HONEYPOT_FIELD]
  if (caller.kind === 'visitor' && typeof honeypot === 'string' && honeypot.trim()) return answer({ received: true })

  const action = String(body['action'] ?? '')
  const hostId = String(body['hostId'] ?? '')
  const pluginId = body['pluginId']
  if (!DOC_ID.test(hostId) || !isVisitorUploadSegment(hostId) || !isPluginRecordPluginId(pluginId)) {
    return refuse(400, 'This needs a site and a plugin.')
  }
  if (!(await deps.pluginAllowed(hostId, pluginId))) return refuse(404, 'Not found')

  const firestore = deps.firestore()
  const records = firestore.collection('hosts').doc(hostId).collection(PLUGIN_RECORDS_COLLECTION)
  const now = deps.now()

  if (action === 'list') {
    const collection = body['collection']
    if (!isPluginRecordCollection(collection)) return refuse(400, 'Unknown collection')
    let query = records.where('pluginId', '==', pluginId).where('collection', '==', collection)
    // A visitor sees published staff records; a member sees every staff
    // record, or every record of the collection with `includeDrafts`.
    if (caller.kind === 'visitor' || body['includeDrafts'] !== true) query = query.where('staff', '==', true)
    if (caller.kind === 'visitor') query = query.where('published', '==', true)
    const snapshot = await query.limit(PLUGIN_RECORD_LIST_LIMIT).get()
    const views = snapshot.docs
      .map((doc) => pluginRecordView(doc.id, doc.data() as StoredRecord))
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
    return answer({ records: views })
  }

  if (action === 'mine') {
    const collection = body['collection']
    if (!isPluginRecordCollection(collection)) return refuse(400, 'Unknown collection')
    const handles = (Array.isArray(body['handles']) ? body['handles'] : [])
      .slice(-PLUGIN_RECORD_MINE_LIMIT)
      .filter(
        (entry): entry is { id: string; key: string } =>
          !!entry && isPluginRecordId((entry as { id?: unknown }).id) && isPluginRecordOwnerKey((entry as { key?: unknown }).key),
      )
    if (!handles.length) return answer({ records: [], missing: [] })
    const snapshots = await firestore.getAll(...handles.map((entry) => records.doc(entry.id)))
    const views: PluginRecordView[] = []
    const missing: string[] = []
    snapshots.forEach((snapshot, index) => {
      const record = snapshot.data() as StoredRecord | undefined
      const handle = handles[index]
      if (!record || record.pluginId !== pluginId || !keyMatches(record.ownerKeyHash, handle?.key)) {
        if (handle) missing.push(handle.id)
        return
      }
      if (record.collection === collection) views.push(pluginRecordView(snapshot.id, record))
    })
    views.sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    return answer({ records: views, missing })
  }

  if (action === 'create') {
    const collection = body['collection']
    if (!isPluginRecordCollection(collection)) return refuse(400, 'Unknown collection')
    const data = cleanPluginRecordData(body['data'])
    if (!data) return refuse(413, 'This is too large to save.', 'size')
    const line = body['line'] === undefined || body['line'] === null ? null : cleanPluginRecordLine(body['line'])
    const id = deps.newRecordId()
    const staff = caller.kind === 'member'
    const key = staff ? null : deps.newOwnerKey()
    const record: StoredRecord = {
      pluginId,
      collection,
      staff,
      published: staff && body['published'] === true,
      data,
      files: {},
      line,
      createdAtMs: now,
      updatedAtMs: now,
      ...(key ? { ownerKeyHash: hashPluginRecordKey(key) } : {}),
      ...(caller.kind === 'member' ? { createdBy: caller.uid, updatedBy: caller.uid } : {}),
    }
    await records.doc(id).create(record)
    return answer({ record: pluginRecordView(id, record), ...(key ? { key } : {}) })
  }

  const recordId = body['recordId']
  if (!isPluginRecordId(recordId)) return refuse(400, 'Unknown record')
  const ref = records.doc(recordId)
  const snapshot = await ref.get()
  const record = snapshot.data() as StoredRecord | undefined
  if (!record || record.pluginId !== pluginId) return refuse(404, UNKNOWN)
  const key = body['key']
  const scope = pluginRecordScope(hostId, pluginId, recordId)

  if (action === 'get') {
    if (!mayRead(caller, record, key)) return refuse(404, UNKNOWN)
    return answer({ record: pluginRecordView(recordId, record) })
  }

  if (action === 'delete') {
    // A member may delete any record; a visitor only their own, unlocked.
    if (caller.kind === 'visitor') {
      const allowed = mayWrite(caller, record, key)
      if (allowed === 'no') return refuse(404, UNKNOWN)
      if (allowed === 'locked') return refuse(409, LOCKED, 'locked')
    }
    await ref.delete()
    const uploads = await deps.uploads()
    await uploads.removeAll(scope)
    return answer({ removed: true })
  }

  const allowed = mayWrite(caller, record, key)
  if (allowed === 'no') return refuse(caller.kind === 'member' ? 403 : 404, caller.kind === 'member' ? 'A shopper’s record can’t be changed here.' : UNKNOWN)
  if (allowed === 'locked') return refuse(409, LOCKED, 'locked')
  const stamp = caller.kind === 'member' ? { updatedBy: caller.uid } : {}

  if (action === 'update') {
    const patch: Partial<StoredRecord> = { updatedAtMs: now, ...stamp }
    if (body['data'] !== undefined) {
      const data = cleanPluginRecordData(body['data'])
      if (!data) return refuse(413, 'This is too large to save.', 'size')
      patch.data = data
    }
    if (body['line'] !== undefined) patch.line = body['line'] === null ? null : cleanPluginRecordLine(body['line'])
    if (caller.kind === 'member' && typeof body['published'] === 'boolean') patch.published = body['published']
    const outcome = await firestore.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() as StoredRecord | undefined
      if (!current) return 'gone' as const
      // An order may have taken it since it was read.
      if (caller.kind === 'visitor' && typeof current.lockedAtMs === 'number') return 'locked' as const
      transaction.update(ref, patch as FirebaseFirestore.UpdateData<StoredRecord>)
      return { ...current, ...patch } as StoredRecord
    })
    if (outcome === 'gone') return refuse(404, UNKNOWN)
    if (outcome === 'locked') return refuse(409, LOCKED, 'locked')
    return answer({ record: pluginRecordView(recordId, outcome) })
  }

  const uploadCaller: VisitorUploadCaller = caller.kind === 'member' ? { uid: caller.uid } : { ip: caller.ip }

  if (action === 'ticket') {
    const maxFiles = maxFilesFor(record)
    if (storedFiles(record).length >= maxFiles) {
      return refuse(409, `This can hold up to ${maxFiles} files. Remove one to add another.`)
    }
    const uploads = await deps.uploads()
    const minted = await uploads.mint({ scope, request: body['file'], caller: uploadCaller })
    if ('error' in minted) {
      return answer(
        { error: minted.error, code: minted.code },
        minted.status,
        minted.retryAfterSeconds ? { 'Retry-After': String(minted.retryAfterSeconds) } : undefined,
      )
    }
    return answer({ ticket: minted.ticket, upload: minted.upload, file: minted.file })
  }

  if (action === 'finalize') {
    const uploads = await deps.uploads()
    const kept = await uploads.finalize({ scope, ticket: body['ticket'], caller: uploadCaller })
    if ('error' in kept) return refuse(kept.status, kept.error, kept.code)
    const entry: StoredFile = {
      name: kept.file.name,
      contentType: kept.file.contentType,
      size: kept.file.size,
      uploadedAtMs: kept.file.uploadedAtMs,
    }
    const outcome = await firestore.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() as StoredRecord | undefined
      if (!current) return 'gone' as const
      if (caller.kind === 'visitor' && typeof current.lockedAtMs === 'number') return 'locked' as const
      const files = Object.fromEntries(storedFiles(current))
      if (!(kept.file.id in files) && Object.keys(files).length >= maxFilesFor(current)) return 'full' as const
      transaction.update(ref, { files: { ...files, [kept.file.id]: entry }, updatedAtMs: now, ...stamp })
      return 'kept' as const
    })
    if (outcome !== 'kept') {
      await uploads.remove(kept.file.path).catch(() => undefined)
      if (outcome === 'locked') return refuse(409, LOCKED, 'locked')
      if (outcome === 'full') return refuse(409, `This can hold up to ${maxFilesFor(record)} files.`)
      return refuse(404, UNKNOWN)
    }
    return answer({ file: visitorUploadFileView(kept.file) })
  }

  if (action === 'remove-file') {
    const fileId = body['fileId']
    if (!isVisitorUploadSegment(fileId)) return refuse(400, 'Unknown file')
    if (!storedFiles(record).some(([id]) => id === fileId)) return answer({ removed: true })
    const uploads = await deps.uploads()
    await uploads.remove(visitorUploadFinalPath(scope, fileId))
    // The whole map is written, so the removed file leaves it.
    await firestore.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() as StoredRecord | undefined
      if (!current) return
      const files = Object.fromEntries(storedFiles(current).filter(([id]) => id !== fileId))
      transaction.update(ref, { files, updatedAtMs: now, ...stamp })
    })
    return answer({ removed: true })
  }

  return refuse(400, 'Unknown action')
}

/** The headers a record's file is served with: the visitor upload's, but cacheable by the browser alone. */
function fileHeaders(file: StoredFile): Record<string, string> {
  const ascii = file.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file'
  const image = /^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.contentType)
  return {
    'Content-Type': file.contentType,
    'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    'X-Content-Type-Options': 'nosniff',
    // Whatever the bytes turn out to be, they run nothing and load nothing.
    'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    'Cache-Control': 'private, max-age=300',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    // Drawn on the site that keeps it and in the console beside the order.
    'Cross-Origin-Resource-Policy': 'cross-origin',
  }
}

/**
 * `GET /api/plugin-storage/file?hostId&record&file`: a record's file, while
 * the record holds it and the site runs the plugin. The two ids are the
 * permission, as a cart line's picture needs no sign-in.
 */
export async function pluginStorageFileResponse(
  deps: PluginStorageDeps,
  url: URL,
  /** `drafts`: the caller is a member who may edit the site, and sees staff drafts too. */
  options: { drafts?: boolean } = {},
): Promise<Response> {
  const hostId = url.searchParams.get('hostId') ?? ''
  const recordId = url.searchParams.get('record')
  const fileId = url.searchParams.get('file')
  const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  if (!isVisitorUploadSegment(hostId) || !isPluginRecordId(recordId) || !isVisitorUploadSegment(fileId)) return notFound()
  const snapshot = await pluginRecordRef(deps.firestore(), hostId, recordId).get()
  const record = snapshot.data() as StoredRecord | undefined
  if (!record) return notFound()
  // A visitor's unpublished staff draft is not theirs to see.
  if (record.staff && !record.published && !options.drafts) return notFound()
  const file = storedFiles(record).find(([id]) => id === fileId)?.[1]
  if (!file || !(await deps.pluginAllowed(hostId, record.pluginId))) return notFound()
  if (await deps.siteLocked(hostId)) {
    return new Response('This site is paused.', { status: 423, headers: { 'Cache-Control': 'no-store' } })
  }
  const uploads = await deps.uploads()
  const stream = uploads.stream(visitorUploadFinalPath(pluginRecordScope(hostId, record.pluginId, recordId), fileId))
  return new Response(Readable.toWeb(stream as Readable) as ReadableStream, { status: 200, headers: fileHeaders(file) })
}

/*------------------------------------------
 * For the store: what a line shows, and the lock
 *-----------------------------------------*/

/** What an order line shows of a record, read on the server. Null when the record cannot be on a line. */
export async function readPluginRecordLine(
  deps: Pick<PluginStorageDeps, 'firestore'>,
  input: { hostId: string; pluginId: string; recordId: string },
): Promise<{ line: PluginRecordLine; files: VisitorUploadFileView[]; locked: boolean } | null> {
  if (!isPluginRecordId(input.recordId) || !isVisitorUploadSegment(input.hostId)) return null
  const snapshot = await pluginRecordRef(deps.firestore(), input.hostId, input.recordId).get()
  const record = snapshot.data() as StoredRecord | undefined
  if (!record || record.pluginId !== input.pluginId || !record.line) return null
  // A staff draft is never bought.
  if (record.staff && !record.published) return null
  const view = pluginRecordView(snapshot.id, record)
  return { line: record.line, files: view.files, locked: view.locked }
}

/** Marks a record as held by an order (a checkout), so no visitor changes it again. Idempotent. */
export async function lockPluginRecord(
  deps: Pick<PluginStorageDeps, 'firestore' | 'now'>,
  input: { hostId: string; pluginId: string; recordId: string; checkoutId: string },
): Promise<void> {
  if (!isPluginRecordId(input.recordId) || !isVisitorUploadSegment(input.hostId)) return
  const ref = pluginRecordRef(deps.firestore(), input.hostId, input.recordId)
  await deps.firestore().runTransaction(async (transaction) => {
    const record = (await transaction.get(ref)).data() as StoredRecord | undefined
    if (!record || record.pluginId !== input.pluginId || record.staff || typeof record.lockedAtMs === 'number') return
    transaction.update(ref, { lockedAtMs: deps.now(), lockedBy: input.checkoutId.slice(0, 200) })
  })
}
