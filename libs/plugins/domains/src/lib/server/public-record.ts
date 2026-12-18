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

import type { ConfiguredUrlReadResult } from '@aglyn/tenant-data-admin/server/configured-url-fetch'

/*
 * WHAT A PUBLIC LOOKUP SHOWS ABOUT THE REGISTRANT (AGL-4318).
 *
 * Squarespace and Shopify promise WHOIS privacy. The registrar here has no
 * privacy setting to promise from, so the Domains page reports what anyone
 * can actually see instead, read from the domain's public registration
 * record (RDAP, the successor to WHOIS):
 *
 * 1. IANA's bootstrap file names the registry's RDAP server for the ending.
 * 2. The registry's record names the registrar's record (`rel: related`);
 *    for a "thin" registry such as .com only the registrar's holds a contact.
 * 3. The record is checked for the registrant's name and email as this
 *    workspace gave them (both the details sent at registration and an edit
 *    still waiting for the next renewal). Either one present is "shown"; a record that
 *    lists a registrant without them is "hidden"; anything else, including a
 *    thin record with no registrar link, is "unknown" — never a guess.
 *
 * Same rules as Domain Connect discovery: never throws, every request bounded
 * and https-only through the public-URL reader, only the domain name sent.
 */

export type PublicRecordState = 'hidden' | 'shown' | 'unknown'

export interface PublicRecordAnswer {
  state: PublicRecordState
  /** Which of the stored details a public lookup shows, when `shown`. */
  shows: ('name' | 'email')[]
  checkedAtMs: number
}

export interface PublicRecordDeps {
  read(
    url: string,
    init: Omit<RequestInit, 'redirect'>,
    options: { maxBytes: number },
  ): Promise<ConfiguredUrlReadResult>
  now(): number
}

export const IANA_RDAP_BOOTSTRAP = 'https://data.iana.org/rdap/dns.json'
const BOOTSTRAP_MAX_BYTES = 256 * 1024
const RECORD_MAX_BYTES = 128 * 1024
const REQUEST_TIMEOUT_MS = 4000
const BOOTSTRAP_CACHE_MS = 24 * 60 * 60 * 1000
/** How long one domain's answer is reused; a privacy change is not urgent. */
export const PUBLIC_RECORD_CACHE_MS = 6 * 60 * 60 * 1000
/** Domains remembered at once; the oldest is dropped past this. */
const ANSWER_LIMIT = 500

let bootstrap: { atMs: number; services: [string[], string[]][] } | null = null
const answers = new Map<string, PublicRecordAnswer>()

export function resetPublicRecordCache(): void {
  bootstrap = null
  answers.clear()
}

/** The registry's RDAP base for a domain's ending, from IANA's bootstrap. */
export function rdapBaseFor(domain: string, services: readonly (readonly [readonly string[], readonly string[]])[]): string | null {
  const labels = domain.toLowerCase().split('.')
  // Longest ending first: `co.uk` before `uk`.
  for (let at = 1; at < labels.length; at += 1) {
    const ending = labels.slice(at).join('.')
    const service = services.find(([endings]) => endings.includes(ending))
    const base = service?.[1].find((url) => url.startsWith('https://'))
    if (base) return base.endsWith('/') ? base : `${base}/`
  }
  return null
}

/** The registrar's own record, which a registry record links to. */
export function registrarRecordUrl(record: unknown): string | null {
  const links = (record as { links?: unknown })?.links
  if (!Array.isArray(links)) return null
  for (const link of links as Record<string, unknown>[]) {
    const href = typeof link['href'] === 'string' ? link['href'] : ''
    if (link['rel'] === 'related' && href.startsWith('https://') && /domain\//i.test(href)) return href
  }
  return null
}

/** Every text value in a vCard, flattened (`adr` is a list of parts). */
function vcardTexts(entity: Record<string, unknown>): string[] {
  const card = entity['vcardArray']
  const fields = Array.isArray(card) && Array.isArray(card[1]) ? (card[1] as unknown[][]) : []
  return fields.flatMap((field) => {
    const value = field[3]
    return (Array.isArray(value) ? value : [value]).filter((part): part is string => typeof part === 'string')
  })
}

function entitiesOf(record: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return
    for (const entity of list as Record<string, unknown>[]) {
      out.push(entity)
      walk(entity['entities'])
    }
  }
  walk((record as { entities?: unknown })?.entities)
  return out
}

const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Whether a record shows the registrant's stored name or email. `null` when
 * the record lists no registrant at all, so it can't answer.
 */
export function assessPublicRecord(
  record: unknown,
  registrants: readonly { name: string; email: string }[],
): { state: 'hidden' | 'shown'; shows: ('name' | 'email')[] } | null {
  const listed = entitiesOf(record).filter(
    (entity) => Array.isArray(entity['roles']) && (entity['roles'] as unknown[]).includes('registrant'),
  )
  if (!listed.length) return null
  const texts = listed.flatMap(vcardTexts).map(norm)
  const shows = new Set<'name' | 'email'>()
  for (const registrant of registrants) {
    const name = norm(registrant.name)
    const email = norm(registrant.email)
    if (name.length >= 3 && texts.some((text) => text.includes(name))) shows.add('name')
    if (email.includes('@') && texts.some((text) => text === email || text === `mailto:${email}`)) shows.add('email')
  }
  const named = (['name', 'email'] as const).filter((field) => shows.has(field))
  return { state: named.length ? 'shown' : 'hidden', shows: named }
}

async function readJson(deps: PublicRecordDeps, url: string, maxBytes: number): Promise<unknown> {
  const read = await deps
    .read(
      url,
      { method: 'GET', headers: { Accept: 'application/rdap+json, application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
      { maxBytes },
    )
    .catch(() => null)
  if (!read || !read.ok || read.status < 200 || read.status >= 300 || !read.body) return null
  try {
    return JSON.parse(read.body)
  } catch {
    return null
  }
}

async function bootstrapServices(deps: PublicRecordDeps): Promise<[string[], string[]][] | null> {
  const nowMs = deps.now()
  if (bootstrap && nowMs - bootstrap.atMs < BOOTSTRAP_CACHE_MS) return bootstrap.services
  const json = (await readJson(deps, IANA_RDAP_BOOTSTRAP, BOOTSTRAP_MAX_BYTES)) as { services?: unknown } | null
  if (!json || !Array.isArray(json.services)) return null
  bootstrap = { atMs: nowMs, services: json.services as [string[], string[]][] }
  return bootstrap.services
}

/** What a public lookup of `domain` shows about its registrant. Never throws. */
export async function readPublicRecord(
  domain: string,
  registrants: readonly { name: string; email: string }[],
  deps: PublicRecordDeps,
): Promise<PublicRecordAnswer> {
  const nowMs = deps.now()
  const key = [domain, ...registrants.map((r) => `${norm(r.name)}|${norm(r.email)}`)].join('|')
  const hit = answers.get(key)
  if (hit && nowMs - hit.checkedAtMs < PUBLIC_RECORD_CACHE_MS) return hit
  let answer: PublicRecordAnswer = { state: 'unknown', shows: [], checkedAtMs: nowMs }
  try {
    const services = await bootstrapServices(deps)
    const base = services ? rdapBaseFor(domain, services) : null
    const registry = base ? await readJson(deps, `${base}domain/${encodeURIComponent(domain)}`, RECORD_MAX_BYTES) : null
    const registrarUrl = registry ? registrarRecordUrl(registry) : null
    const registrar = registrarUrl ? await readJson(deps, registrarUrl, RECORD_MAX_BYTES) : null
    const assessed =
      (registrar ? assessPublicRecord(registrar, registrants) : null) ??
      (registry ? assessPublicRecord(registry, registrants) : null)
    if (assessed) answer = { ...assessed, checkedAtMs: nowMs }
  } catch {
    // Already `unknown`.
  }
  // An unknown is retried on the next view, not held for hours.
  if (answer.state !== 'unknown') {
    answers.set(key, answer)
    while (answers.size > ANSWER_LIMIT) {
      const oldest = answers.keys().next().value
      if (oldest === undefined) break
      answers.delete(oldest)
    }
  }
  return answer
}
