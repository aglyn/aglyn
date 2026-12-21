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

import type { HostActivityActor } from './activity-presenter'
import { PLATFORM_BRAND_NAME } from './platform-brand'

/*
 * WHO CHANGED A PAGE, ON THE PAGE ITSELF.
 *
 * A site's designed documents — a screen, layout or component, each of their
 * versions, and a version's working draft (`versions/{v}/draft/current`) —
 * carry the actor of their last write beside its time, so the document
 * answers "who did this" on its own, without a join against the activity log:
 *
 *   updatedBy   uid of the person the write was for, or a `system:` id
 *   updatedVia  how it arrived when that was not the person's own console:
 *               `api-key:<name>`, `connected-app:<name>`, `ai-job:<jobId>`,
 *               `assistant`, `system:<what>`; `null` for the console itself
 *   updatedAt   when
 *
 * A publish adds the same pair for the act of making it live:
 *
 *   version doc:            publishedBy, publishedVia, publishedAt
 *   screen/layout/component: publishedBy, publishedVia, lastPublishedAt
 *
 * The parent keeps `lastPublishedAt` apart from a screen's `publishedAt`,
 * which already means "when this route went live" and is cleared on
 * unpublish; a republish of the content is not a new route.
 *
 * `updatedVia` is always written, `null` included, so a merge never leaves a
 * previous writer's channel on a document a person has since saved. The
 * Firestore rules hold a browser to `updatedBy == request.auth.uid` and
 * `updatedVia == null` on every write to these paths, so no client path can
 * skip or forge the stamp; server writes use the same helpers.
 */

/** The writer of one change: a person (or a `system:` id) and how it arrived. */
export interface ContentWriteActor {
  /** The uid the write was for, or a `system:<what>` id for platform jobs. */
  uid: string
  /** The channel when it was not the person's own console; see the module note. */
  via?: string | null
}

/** The fields one edit writes. `at` is the caller's clock (a server timestamp, a `Timestamp`). */
export interface ContentEditStamp<T> {
  updatedBy: string
  updatedVia: string | null
  updatedAt: T
}

/** The fields a publish writes on the version that went live. */
export interface VersionPublishStamp<T> {
  publishedBy: string
  publishedVia: string | null
  publishedAt: T
}

/** The fields a publish writes on the screen, layout or component itself. */
export interface ParentPublishStamp<T> {
  publishedBy: string
  publishedVia: string | null
  lastPublishedAt: T
}

/**
 * The tracked documents, by path: a screen, layout or component under a
 * host, one of its versions, or a version's draft. Anything else under them
 * (and every other collection) is not, because those carry rules of their own
 * that a stray field could trip.
 */
const TRACKED_CONTENT_PATH =
  /^hosts\/[^/]+\/(?:screens|layouts|components)\/[^/]+(?:\/versions\/[^/]+(?:\/draft\/[^/]+)?)?$/

/** True for a document path whose writes carry the content write stamp. */
export function isTrackedContentPath(path: string): boolean {
  return TRACKED_CONTENT_PATH.test(path)
}

/** The id the platform's own jobs write as, e.g. `system:media-move`. */
export function systemContentActor(what: string): ContentWriteActor {
  return { uid: `system:${what}`, via: `system:${what}` }
}

/**
 * The content actor for a write recorded in the activity log as `actor`: an
 * API key or a connected app names itself in `updatedVia`, a person in the
 * console names nothing. `via` overrides, for a channel the activity actor
 * does not carry (an AI job, the assistant).
 */
export function contentActorFromActivity(
  actor: Pick<HostActivityActor, 'uid' | 'apiKeyName' | 'connectedAppName'>,
  via?: string | null,
): ContentWriteActor {
  if (via) return { uid: actor.uid, via }
  if (actor.connectedAppName) return { uid: actor.uid, via: `connected-app:${actor.connectedAppName}` }
  if (actor.apiKeyName) return { uid: actor.uid, via: `api-key:${actor.apiKeyName}` }
  return { uid: actor.uid, via: null }
}

/** The `updatedBy`/`updatedVia`/`updatedAt` of one edit. */
export function contentEditStamp<T>(actor: ContentWriteActor, at: T): ContentEditStamp<T> {
  return { updatedBy: actor.uid, updatedVia: actor.via ?? null, updatedAt: at }
}

/** What a publish writes on the version that went live (with its edit stamp). */
export function versionPublishStamp<T>(actor: ContentWriteActor, at: T): VersionPublishStamp<T> {
  return { publishedBy: actor.uid, publishedVia: actor.via ?? null, publishedAt: at }
}

/** What a publish writes on the screen, layout or component it went live on. */
export function parentPublishStamp<T>(actor: ContentWriteActor, at: T): ParentPublishStamp<T> {
  return { publishedBy: actor.uid, publishedVia: actor.via ?? null, lastPublishedAt: at }
}

/** The fields a version's publish stamp occupies. */
export const VERSION_PUBLISH_FIELDS = ['publishedBy', 'publishedVia', 'publishedAt'] as const

/**
 * A version's data without its publish stamp, for a copy that becomes a new
 * version: the copy has not been published by anyone yet.
 */
export function withoutVersionPublishStamp<D extends Record<string, unknown>>(data: D): D {
  const copy = { ...data }
  for (const field of VERSION_PUBLISH_FIELDS) delete copy[field]
  return copy
}

/** The fields a screen's, layout's or component's publish stamp occupies. */
export const PARENT_PUBLISH_FIELDS = ['publishedBy', 'publishedVia', 'lastPublishedAt'] as const

/** A parent's data without its publish stamp, for a copy that is a new document. */
export function withoutParentPublishStamp<D extends Record<string, unknown>>(data: D): D {
  const copy = { ...data }
  for (const field of PARENT_PUBLISH_FIELDS) delete copy[field]
  return copy
}

/** The stored writer of a document, read defensively, for history lists. */
export interface StoredContentWriter {
  by: string | null
  via: string | null
}

/** Who last saved a stored document; `by` is `createdBy` for one never saved since. */
export function storedEditWriter(data: Record<string, unknown> | null | undefined): StoredContentWriter {
  const by = typeof data?.['updatedBy'] === 'string' ? data['updatedBy'] : null
  const created = typeof data?.['createdBy'] === 'string' ? data['createdBy'] : null
  const via = typeof data?.['updatedVia'] === 'string' ? data['updatedVia'] : null
  return { by: by ?? created, via: by ? via : null }
}

/** Who last published a stored version, or nobody when it never went live under this tracking. */
export function storedPublishWriter(data: Record<string, unknown> | null | undefined): StoredContentWriter {
  const by = typeof data?.['publishedBy'] === 'string' ? data['publishedBy'] : null
  const via = typeof data?.['publishedVia'] === 'string' ? data['publishedVia'] : null
  return { by, via: by ? via : null }
}

/**
 * A channel as a reader sees it: `via Zapier (API key)`, `by the AI`, or
 * `null` for the console. Unknown shapes print their raw value rather than
 * vanish, since the field exists to be read.
 */
export function contentViaLabel(via: string | null | undefined): string | null {
  if (!via) return null
  const [kind, ...rest] = via.split(':')
  const name = rest.join(':')
  switch (kind) {
    case 'api-key':
      return name ? `via API key ${name}` : 'via an API key'
    case 'connected-app':
      return name ? `via ${name}` : 'via a connected app'
    case 'ai-job':
      return `via ${PLATFORM_BRAND_NAME} AI`
    case 'assistant':
      return 'via the assistant'
    case 'system':
      return `by ${PLATFORM_BRAND_NAME}`
    default:
      return `via ${via}`
  }
}

/**
 * A stored writer as a history list prints it after "by": `you`, an address, the platform's
 * name (`PLATFORM_BRAND_NAME`) for its own jobs, the raw id when nothing better is known,
 * followed by the channel (`… via API key Zapier`). `null` when nobody is
 * recorded, which a list shows as no attribution rather than a guess.
 */
export function contentWriterLabel(
  writer: StoredContentWriter,
  context: { selfUid?: string | null; emailOf?: (uid: string) => string | null | undefined },
): string | null {
  if (!writer.by) return null
  const via = contentViaLabel(writer.via)
  let who: string
  if (writer.by.startsWith('system:')) return PLATFORM_BRAND_NAME
  if (writer.by === 'api') {
    who = 'an integration'
  } else if (context.selfUid && writer.by === context.selfUid) {
    who = 'you'
  } else {
    who = context.emailOf?.(writer.by) ?? writer.by
  }
  if (!via) return who
  // A platform job acting for a person: a scheduled publish, a media move.
  return via.startsWith('by ') ? `${who}, applied ${via}` : `${who} ${via}`
}
