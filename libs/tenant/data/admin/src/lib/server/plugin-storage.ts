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
 * - a visitor signed in to the site's own account (AGL-4346) owns what they
 *   make through the account instead of a key, on every device, and `claim`
 *   moves what this browser made before into it. A key opens nothing an
 *   account owns, so the next person on a shared computer sees none of it;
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

/**
 * Who is calling: a visitor (by address, and by the site account they are
 * signed in to, read from its own session) or a member (by uid, already
 * checked).
 */
export type PluginStorageCaller = { kind: 'visitor'; ip: string; accountId?: string | null } | { kind: 'member'; uid: string }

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
  /** The site account that owns it (AGL-4346); it answers to no key then. */
  accountId?: string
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

/** Whether a visitor's record is this visitor's: their account's, or one their key opens. */
function visitorOwns(caller: Extract<PluginStorageCaller, { kind: 'visitor' }>, record: StoredRecord, key: unknown): boolean {
  if (record.staff) return false
  if (record.accountId) return record.accountId === caller.accountId
  return keyMatches(record.ownerKeyHash, key)
}

/** The handles a browser presents, checked and bounded. */
function readHandles(input: unknown): Array<{ id: string; key: string }> {
  return (Array.isArray(input) ? input : [])
    .slice(-PLUGIN_RECORD_MINE_LIMIT)
    .filter(
      (entry): entry is { id: string; key: string } =>
        !!entry && isPluginRecordId((entry as { id?: unknown }).id) && isPluginRecordOwnerKey((entry as { key?: unknown }).key),
    )
}

/** May this caller change this record? (Reading is wider: see `mayRead`.) */
function mayWrite(caller: PluginStorageCaller, record: StoredRecord, key: unknown): 'yes' | 'locked' | 'no' {
  if (caller.kind === 'member') return record.staff ? 'yes' : 'no'
  if (!visitorOwns(caller, record, key)) return 'no'
  return typeof record.lockedAtMs === 'number' ? 'locked' : 'yes'
}

function mayRead(caller: PluginStorageCaller, record: StoredRecord, key: unknown): boolean {
  if (caller.kind === 'member') return true
  if (record.staff) return record.published === true
  return visitorOwns(caller, record, key)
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
    // The next ones of a long list (AGL-4352). By id, the order the store
    // answers in anyway, so it needs no index of its own.
    const after = body['after']
    if (after !== undefined && !isPluginRecordId(after)) return refuse(400, 'Unknown record')
    if (after) query = query.orderBy('__name__').startAfter(after)
    const snapshot = await query.limit(PLUGIN_RECORD_LIST_LIMIT).get()
    const views = snapshot.docs
      .map((doc) => pluginRecordView(doc.id, doc.data() as StoredRecord))
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
    return answer({ records: views })
  }

  if (action === 'mine') {
    const collection = body['collection']
    if (!isPluginRecordCollection(collection)) return refuse(400, 'Unknown collection')
    const handles = readHandles(body['handles'])
    const accountId = caller.kind === 'visitor' ? caller.accountId ?? null : null
    const views = new Map<string, PluginRecordView>()
    const missing: string[] = []
    // What this browser holds that the account could take (`claim`).
    let unclaimed = 0
    if (handles.length) {
      const snapshots = await firestore.getAll(...handles.map((entry) => records.doc(entry.id)))
      snapshots.forEach((snapshot, index) => {
        const record = snapshot.data() as StoredRecord | undefined
        const handle = handles[index]
        if (!record || record.pluginId !== pluginId || caller.kind !== 'visitor' || !visitorOwns(caller, record, handle?.key)) {
          if (handle) missing.push(handle.id)
          return
        }
        if (accountId && !record.accountId) unclaimed += 1
        if (record.collection === collection) views.set(snapshot.id, pluginRecordView(snapshot.id, record))
      })
    }
    if (accountId) {
      const owned = await records
        .where('accountId', '==', accountId)
        .where('pluginId', '==', pluginId)
        .where('collection', '==', collection)
        .limit(PLUGIN_RECORD_LIST_LIMIT)
        .get()
      for (const doc of owned.docs) views.set(doc.id, pluginRecordView(doc.id, doc.data() as StoredRecord))
    }
    const sorted = [...views.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, PLUGIN_RECORD_MINE_LIMIT)
    return answer({ records: sorted, missing, ...(accountId ? { account: true, unclaimed } : {}) })
  }

  // What this browser made before its visitor signed in joins the account
  // (AGL-4346): only records its keys open, and none another account has.
  if (action === 'claim') {
    if (caller.kind !== 'visitor' || !caller.accountId) return refuse(401, 'Sign in to keep this in your account.', 'signed-out')
    const accountId = caller.accountId
    const claimed: string[] = []
    for (const handle of readHandles(body['handles'])) {
      const ref = records.doc(handle.id)
      const taken = await firestore.runTransaction(async (transaction) => {
        const record = (await transaction.get(ref)).data() as StoredRecord | undefined
        if (!record || record.pluginId !== pluginId || record.accountId || !visitorOwns(caller, record, handle.key)) return false
        transaction.update(ref, { accountId, ownerKeyHash: '' })
        return true
      })
      if (taken) claimed.push(handle.id)
    }
    return answer({ claimed })
  }

  if (action === 'create') {
    const collection = body['collection']
    if (!isPluginRecordCollection(collection)) return refuse(400, 'Unknown collection')
    const data = cleanPluginRecordData(body['data'])
    if (!data) return refuse(413, 'This is too large to save.', 'size')
    const line = body['line'] === undefined || body['line'] === null ? null : cleanPluginRecordLine(body['line'])
    const id = deps.newRecordId()
    const staff = caller.kind === 'member'
    const accountId = caller.kind === 'visitor' ? caller.accountId ?? null : null
    // An account's record answers to the account, so it needs no key.
    const key = staff || accountId ? null : deps.newOwnerKey()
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
      ...(accountId ? { accountId } : {}),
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
  if (!record || record.pluginId !== pluginId) return refuse(404, UNKNOWN, 'missing')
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
  if (allowed === 'no') return refuse(caller.kind === 'member' ? 403 : 404, caller.kind === 'member' ? 'A shopper’s record can’t be changed here.' : UNKNOWN, caller.kind === 'member' ? undefined : 'missing')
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
    if (outcome === 'gone') return refuse(404, UNKNOWN, 'missing')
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

/**
 * A site account was removed (AGL-4346): its plugin records go with it, and
 * their files. One an order holds stays, as the order does, and belongs to
 * nobody. Answers how many were deleted.
 */
export async function removeAccountPluginRecords(
  deps: Pick<PluginStorageDeps, 'firestore' | 'uploads'>,
  input: { hostId: string; accountId: string },
): Promise<number> {
  if (!input.accountId || !isVisitorUploadSegment(input.hostId)) return 0
  const records = deps.firestore().collection('hosts').doc(input.hostId).collection(PLUGIN_RECORDS_COLLECTION)
  let removed = 0
  for (;;) {
    const page = await records.where('accountId', '==', input.accountId).limit(PLUGIN_RECORD_LIST_LIMIT).get()
    if (!page.docs.length) return removed
    for (const doc of page.docs) {
      const record = doc.data() as StoredRecord
      if (typeof record.lockedAtMs === 'number') {
        await records.doc(doc.id).update({ accountId: '' })
        continue
      }
      await records.doc(doc.id).delete()
      removed += 1
      const uploads = await deps.uploads()
      await uploads.removeAll(pluginRecordScope(input.hostId, record.pluginId, doc.id))
    }
  }
}
