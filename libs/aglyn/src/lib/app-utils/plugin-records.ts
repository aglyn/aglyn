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

import { definePluginServiceContract, resolvePluginServices } from '../plugin-manager/plugin-services'
import { signedInHintCookieName } from './sign-in-hint-cookie'
import { SIGNED_IN_ROOT_ATTRIBUTE } from './sign-in-visibility'
import type { VisitorUploadFileView, VisitorUploadRequest } from './visitor-upload'
import { sendVisitorUpload, type VisitorUploadOutcome } from './visitor-upload-client'

/*==========================================
 * A PLUGIN'S OWN RECORDS AND FILES ON A SITE (AGL-4291).
 *
 * A marketplace plugin runs no server code, so the platform keeps what it
 * needs to keep for it: small JSON records, and the files that go with them,
 * private to the site, in `hosts/{hostId}/pluginRecords/{recordId}` and
 * `hosts/{hostId}/private/uploads/plugin-{plugin}/{recordId}/`.
 *
 * Two kinds of record, by who made it:
 *
 * - **A staff record** is made in the console by a member who may edit the
 *   site. It is shown to visitors only once it is published, and only a
 *   member changes it. A product designer's templates are these.
 * - **A visitor's record** is made on the site by whoever is on the page. It
 *   answers only to the key it was made with, which the visitor's browser
 *   keeps and the platform holds only as a hash. A shopper's saved design is
 *   one of these. When the visitor is signed in to the site's own account
 *   (AGL-4346) it belongs to the account instead, on every device they sign
 *   in on, and what the browser made before joins it at the next `mine`.
 *
 * A record may carry what an order line shows of it (`line`): a title, a few
 * summary lines and a preview picture. When a cart line names the record
 * (`extensions`), the store reads that, never what the browser says. Once an
 * order holds a record it is LOCKED and no visitor changes it again: the
 * shopper makes a copy instead.
 *
 * Ids are random and long, so a record's id is not guessable from another's,
 * and a file is served by its record's id and its own.
 *=========================================*/

/** The Firestore collection under a host. */
export const PLUGIN_RECORDS_COLLECTION = 'pluginRecords'

/** How large a record's `data` may be, as JSON. */
export const PLUGIN_RECORD_MAX_DATA_BYTES = 100 * 1024

/** Files one record may hold. */
export const PLUGIN_RECORD_MAX_FILES = 20

/** Published records one list answers. */
export const PLUGIN_RECORD_LIST_LIMIT = 200

/** Records a visitor's browser asks for at once. */
export const PLUGIN_RECORD_MINE_LIMIT = 50

/** A plugin id: the manifest's id, or a marketplace identity (`handle.id`). */
const PLUGIN_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/
/** A collection: what kind of record (`templates`, `designs`). */
const COLLECTION = /^[a-z][a-z0-9-]{0,39}$/
/** A record's id, as minted here. */
const RECORD_ID = /^[A-Za-z0-9_-]{20,64}$/
/** A visitor's key, as minted here. */
const OWNER_KEY = /^[A-Za-z0-9_-]{32,128}$/

export function isPluginRecordPluginId(value: unknown): value is string {
  return typeof value === 'string' && PLUGIN_ID.test(value)
}

export function isPluginRecordCollection(value: unknown): value is string {
  return typeof value === 'string' && COLLECTION.test(value)
}

export function isPluginRecordId(value: unknown): value is string {
  return typeof value === 'string' && RECORD_ID.test(value)
}

export function isPluginRecordOwnerKey(value: unknown): value is string {
  return typeof value === 'string' && OWNER_KEY.test(value)
}

/**
 * The upload purpose a plugin's files are kept under: `plugin-` and the id
 * with every character a path segment may not hold made `_`.
 */
export function pluginRecordUploadPurpose(pluginId: string): string {
  return `plugin-${pluginId.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 128)
}

/** What an order line shows of a record. */
export interface PluginRecordLine {
  /** The product the record is for, when it is for one. A cart line of another product is refused. */
  productId?: string
  title: string
  summary: string[]
  /** One of the record's files, drawn as the line's picture. */
  previewFileId?: string
}

/** A record as a page sees it. */
export interface PluginRecordView {
  id: string
  pluginId: string
  collection: string
  /** Made by a member in the console. */
  staff: boolean
  /** Shown to visitors (a staff record only). */
  published: boolean
  /** An order holds it; visitors can no longer change it. */
  locked: boolean
  data: Record<string, unknown>
  files: VisitorUploadFileView[]
  line?: PluginRecordLine
  createdAtMs: number
  updatedAtMs: number
}

const LINE_TITLE_MAX = 120
const LINE_SUMMARY_MAX = 12
const LINE_TEXT_MAX = 200

const cleanText = (value: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex -- control characters are what is removed
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : ''

/** A line block as sent, cleaned; null when it has no title. */
export function cleanPluginRecordLine(input: unknown): PluginRecordLine | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const raw = input as Record<string, unknown>
  const title = cleanText(raw['title'], LINE_TITLE_MAX)
  if (!title) return null
  const summary = Array.isArray(raw['summary'])
    ? raw['summary'].map((entry) => cleanText(entry, LINE_TEXT_MAX)).filter(Boolean).slice(0, LINE_SUMMARY_MAX)
    : []
  const productId = cleanText(raw['productId'], 128)
  const previewFileId = cleanText(raw['previewFileId'], 128)
  return {
    title,
    summary,
    ...(productId && /^[^/]{1,128}$/.test(productId) ? { productId } : {}),
    ...(previewFileId && /^[A-Za-z0-9_-]{1,128}$/.test(previewFileId) ? { previewFileId } : {}),
  }
}

/**
 * A record's data as sent: a plain JSON object no larger than the limit.
 * Null when it is not one; the answer is a fresh copy, so nothing the caller
 * holds rides along.
 */
export function cleanPluginRecordData(input: unknown): Record<string, unknown> | null {
  if (input === undefined) return {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  let encoded: string
  try {
    encoded = JSON.stringify(input)
  } catch {
    return null
  }
  if (new TextEncoder().encode(encoded).length > PLUGIN_RECORD_MAX_DATA_BYTES) return null
  return JSON.parse(encoded) as Record<string, unknown>
}

/** The path a site serves one record's file at. */
export function pluginRecordFileUrl(hostId: string, recordId: string, fileId: string): string {
  const query = new URLSearchParams({ hostId, record: recordId, file: fileId })
  return `/api/plugin-storage/file?${query.toString()}`
}

/*------------------------------------------
 * The client a plugin calls
 *-----------------------------------------*/

/** Why a call was refused, in words a person can read. */
export type PluginStorageResult<T> = { ok: true; value: T } | { ok: false; error: string; code?: string }

/** A visitor's record as their browser remembers it. */
export interface PluginRecordHandle {
  id: string
  key: string
}

/**
 * One plugin's records and files on one site. On a published page the
 * records are the visitor's own and the site's published ones; in the
 * console they are every record of the plugin, as a member who may edit the
 * site sees them.
 */
export interface PluginStorage {
  readonly hostId: string
  readonly pluginId: string
  /** Where these calls are made: the visitor's page, or the console. */
  readonly surface: 'site' | 'console'
  /**
   * Published records of a collection (the site); every record of it (the
   * console). One call answers at most {@link PLUGIN_RECORD_LIST_LIMIT}, by
   * id: `after`, the highest id of the last answer, asks for the next ones
   * (AGL-4352).
   */
  list(collection: string, options?: { includeDrafts?: boolean; after?: string }): Promise<PluginStorageResult<PluginRecordView[]>>
  /**
   * The visitor's own records, newest first: their account's when they are
   * signed in to the site, and those this browser made (the site); empty in
   * the console. Signed in, what this browser made joins the account.
   */
  mine(collection: string): Promise<PluginStorageResult<PluginRecordView[]>>
  get(recordId: string): Promise<PluginStorageResult<PluginRecordView>>
  create(input: {
    collection: string
    data?: Record<string, unknown>
    line?: PluginRecordLine | null
    /** A staff record only: shown to visitors. */
    published?: boolean
  }): Promise<PluginStorageResult<PluginRecordView>>
  update(
    recordId: string,
    input: { data?: Record<string, unknown>; line?: PluginRecordLine | null; published?: boolean },
  ): Promise<PluginStorageResult<PluginRecordView>>
  remove(recordId: string): Promise<PluginStorageResult<true>>
  upload(recordId: string, file: Blob & { name: string }): Promise<VisitorUploadOutcome>
  removeFile(recordId: string, fileId: string): Promise<PluginStorageResult<true>>
  /** The address a file is read from, for an `<img>` or a download. */
  fileUrl(recordId: string, fileId: string): string
  /**
   * A file's bytes, read as the caller: in the console, signed as the member,
   * so a staff draft's files are readable before it is published. Null when
   * it cannot be read.
   */
  readFile(recordId: string, fileId: string): Promise<Blob | null>
  /**
   * Whether the visitor is signed in to the site's own account, so what they
   * save is kept there. Always false in the console and on a server.
   */
  signedIn(): boolean
  /** Calls back when the visitor signs in or out; answers how to stop. */
  onSignInChange(listener: (signedIn: boolean) => void): () => void
}

export interface PluginStorageService {
  /** The storage of one plugin on one site. */
  forPlugin(hostId: string, pluginId: string): PluginStorage
}

/**
 * The console's storage for plugins, which signs each call as the member.
 * A plugin does not resolve this itself: {@link pluginStorageFor} answers the
 * console's where it is registered, and the visitor's anywhere else.
 */
/** The only owner whose registration {@link pluginStorageFor} answers: a plugin cannot stand in for it. */
export const PLUGIN_STORAGE_OWNER = 'core'

export const PLUGIN_STORAGE_CONTRACT = definePluginServiceContract<PluginStorageService>('core.pluginStorage', {
  multiple: false,
})

/** How a client reaches its route. */
export interface PluginStorageTransport {
  surface: 'site' | 'console'
  /** POSTs JSON to the records route and answers the parsed body and status. */
  post(body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }>
  /** The address of a file. */
  fileUrl(hostId: string, recordId: string, fileId: string): string
  /** Reads a file as the caller; absent reads its address with a plain fetch. */
  readFile?(hostId: string, recordId: string, fileId: string): Promise<Response>
  /** Where a visitor's keys are kept; absent in the console. */
  keys?: {
    read(hostId: string, pluginId: string): PluginRecordHandle[]
    write(hostId: string, pluginId: string, handles: PluginRecordHandle[]): void
  }
  /** The visitor's sign-in to the site's account; absent in the console. */
  signIn?: {
    signedIn(hostId: string): boolean
    onChange(hostId: string, listener: (signedIn: boolean) => void): () => void
  }
  fetchImpl?: typeof fetch
}

const NOT_REACHED = 'This could not be saved. Check your connection and try again.'

function asResult<T>(answer: { status: number; body: Record<string, unknown> }, pick: (body: Record<string, unknown>) => T): PluginStorageResult<T> {
  if (answer.status >= 200 && answer.status < 300) return { ok: true, value: pick(answer.body) }
  const error = typeof answer.body['error'] === 'string' ? (answer.body['error'] as string) : NOT_REACHED
  const code = typeof answer.body['code'] === 'string' ? (answer.body['code'] as string) : undefined
  return { ok: false, error, ...(code ? { code } : {}) }
}

/** The browser's keys for a site and plugin, from `localStorage`. */
export function browserPluginRecordKeys(): NonNullable<PluginStorageTransport['keys']> {
  const slot = (hostId: string, pluginId: string) => `aglyn.pluginRecords.${hostId}.${pluginId}`
  return {
    read(hostId, pluginId) {
      try {
        const raw = JSON.parse(globalThis.localStorage?.getItem(slot(hostId, pluginId)) ?? '[]') as unknown
        return Array.isArray(raw)
          ? raw.filter(
              (entry): entry is PluginRecordHandle =>
                !!entry && isPluginRecordId((entry as PluginRecordHandle).id) && isPluginRecordOwnerKey((entry as PluginRecordHandle).key),
            )
          : []
      } catch {
        return []
      }
    },
    write(hostId, pluginId, handles) {
      try {
        globalThis.localStorage?.setItem(slot(hostId, pluginId), JSON.stringify(handles.slice(-PLUGIN_RECORD_MINE_LIMIT)))
      } catch {
        // A browser that keeps nothing still saves; it just forgets the list.
      }
    },
  }
}

/**
 * The visitor's sign-in, from the readable hint cookie the site keeps beside
 * its session. The hint decides only what the page offers: the server reads
 * the session itself.
 */
export function browserPluginSignIn(): NonNullable<PluginStorageTransport['signIn']> {
  const signedIn = (hostId: string) => {
    if (typeof document === 'undefined') return false
    const name = signedInHintCookieName(hostId)
    return document.cookie.split(';').some((part) => part.trim() === `${name}=1`)
  }
  return {
    signedIn,
    onChange(hostId, listener) {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => undefined
      let last = signedIn(hostId)
      const check = () => {
        const now = signedIn(hostId)
        if (now === last) return
        last = now
        listener(now)
      }
      // The account element marks the page when its visitor signs in or out;
      // another tab's sign-in is seen when this one is looked at again.
      const observer = new MutationObserver(check)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: [SIGNED_IN_ROOT_ATTRIBUTE] })
      document.addEventListener('visibilitychange', check)
      return () => {
        observer.disconnect()
        document.removeEventListener('visibilitychange', check)
      }
    },
  }
}

/** A plugin's storage over a transport. */
export function createPluginStorage(hostId: string, pluginId: string, transport: PluginStorageTransport): PluginStorage {
  const call = async (body: Record<string, unknown>) => {
    try {
      return await transport.post({ hostId, pluginId, ...body })
    } catch {
      return { status: 0, body: { error: NOT_REACHED } }
    }
  }
  const keyOf = (recordId: string) => transport.keys?.read(hostId, pluginId).find((entry) => entry.id === recordId)?.key
  const record = (body: Record<string, unknown>) => body['record'] as PluginRecordView

  return {
    hostId,
    pluginId,
    surface: transport.surface,
    async list(collection, options) {
      const after = options?.after ? { after: options.after } : {}
      return asResult(await call({ action: 'list', collection, includeDrafts: options?.includeDrafts === true, ...after }), (body) =>
        Array.isArray(body['records']) ? (body['records'] as PluginRecordView[]) : [],
      )
    },
    async mine(collection) {
      const handles = transport.keys?.read(hostId, pluginId) ?? []
      const account = transport.signIn?.signedIn(hostId) === true
      if (!handles.length && !account) return { ok: true, value: [] }
      const raw = await call({ action: 'mine', collection, handles })
      const answer = asResult(raw, (body) => (Array.isArray(body['records']) ? (body['records'] as PluginRecordView[]) : []))
      // Forget the records the site no longer has (`missing`, of any
      // collection); keep the order the browser had.
      const missing = Array.isArray(raw.body['missing']) ? new Set(raw.body['missing'].map(String)) : null
      if (answer.ok && transport.keys && missing?.size) {
        transport.keys.write(hostId, pluginId, handles.filter((entry) => !missing.has(entry.id)))
      }
      // Signed in, with designs from before: they join the account, and the
      // browser forgets their keys, which open nothing from then on.
      if (answer.ok && transport.keys && Number(raw.body['unclaimed']) > 0) {
        const claim = await call({ action: 'claim', handles })
        const claimed = Array.isArray(claim.body['claimed']) ? new Set(claim.body['claimed'].map(String)) : null
        if (claimed?.size) {
          transport.keys.write(
            hostId,
            pluginId,
            transport.keys.read(hostId, pluginId).filter((entry) => !claimed.has(entry.id)),
          )
        }
      }
      return answer
    },
    async get(recordId) {
      return asResult(await call({ action: 'get', recordId, key: keyOf(recordId) }), record)
    },
    async create(input) {
      const answer = await call({ action: 'create', ...input })
      const result = asResult(answer, record)
      const key = answer.body['key']
      if (result.ok && transport.keys && isPluginRecordOwnerKey(key)) {
        const handles = transport.keys.read(hostId, pluginId).filter((entry) => entry.id !== result.value.id)
        transport.keys.write(hostId, pluginId, [...handles, { id: result.value.id, key }])
      }
      return result
    },
    async update(recordId, input) {
      return asResult(await call({ action: 'update', recordId, key: keyOf(recordId), ...input }), record)
    },
    async remove(recordId) {
      const result = asResult(await call({ action: 'delete', recordId, key: keyOf(recordId) }), () => true as const)
      if (result.ok && transport.keys) {
        transport.keys.write(
          hostId,
          pluginId,
          transport.keys.read(hostId, pluginId).filter((entry) => entry.id !== recordId),
        )
      }
      return result
    },
    upload(recordId, file) {
      const key = keyOf(recordId)
      return sendVisitorUpload({
        file,
        fetchImpl: transport.fetchImpl,
        async requestTicket(request: VisitorUploadRequest) {
          const answer = await call({ action: 'ticket', recordId, key, file: request })
          return answer.status === 200
            ? (answer.body as { ticket: string; upload: { url: string; fields: Record<string, string> } })
            : { error: String(answer.body['error'] ?? NOT_REACHED) }
        },
        async finalize(ticket: string) {
          const answer = await call({ action: 'finalize', recordId, key, ticket })
          return answer.status === 200
            ? { file: answer.body['file'] as VisitorUploadFileView }
            : { error: String(answer.body['error'] ?? NOT_REACHED) }
        },
      })
    },
    async removeFile(recordId, fileId) {
      return asResult(await call({ action: 'remove-file', recordId, key: keyOf(recordId), fileId }), () => true as const)
    },
    fileUrl(recordId, fileId) {
      return transport.fileUrl(hostId, recordId, fileId)
    },
    async readFile(recordId, fileId) {
      try {
        const response = transport.readFile
          ? await transport.readFile(hostId, recordId, fileId)
          : await (transport.fetchImpl ?? ((input, init) => fetch(input, init)))(transport.fileUrl(hostId, recordId, fileId))
        return response.ok ? await response.blob() : null
      } catch {
        return null
      }
    },
    signedIn: () => transport.signIn?.signedIn(hostId) === true,
    onSignInChange: (listener) => transport.signIn?.onChange(hostId, listener) ?? (() => undefined),
  }
}

/** The site's own route, called from a published page. */
export function sitePluginStorageTransport(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): PluginStorageTransport {
  return {
    surface: 'site',
    fetchImpl,
    keys: browserPluginRecordKeys(),
    signIn: browserPluginSignIn(),
    fileUrl: pluginRecordFileUrl,
    async post(body) {
      const response = await fetchImpl('/api/plugin-storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      })
      const parsed = (await response.json().catch(() => ({}))) as Record<string, unknown>
      return { status: response.status, body: parsed && typeof parsed === 'object' ? parsed : {} }
    },
  }
}

/**
 * One plugin's records and files on a site, wherever the plugin is drawn:
 * the member's in the console (as the console registered them), the
 * visitor's on a published page.
 */
export function pluginStorageFor(hostId: string, pluginId: string): PluginStorage {
  // Only the platform's own registration: a plugin that registered against
  // the contract would otherwise see every other plugin's calls.
  const service = resolvePluginServices(PLUGIN_STORAGE_CONTRACT).find((entry) => entry.pluginId === PLUGIN_STORAGE_OWNER)?.impl
  return service ? service.forPlugin(hostId, pluginId) : createPluginStorage(hostId, pluginId, sitePluginStorageTransport())
}
