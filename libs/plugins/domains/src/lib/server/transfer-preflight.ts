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

/*
 * WILL THE REGISTRAR REFUSE THIS TRANSFER? (AGL-4316)
 *
 * Checked before the card is touched. The registrar has no endpoint that
 * validates a transfer without placing it, so the reasons it refuses that the
 * public record already shows are read here, from the registry's RDAP record
 * (and DNS for DNSSEC):
 *
 * - DNSSEC on: a signed delegation, or a DS record at the parent.
 * - Locked: `clientTransferProhibited` or `serverTransferProhibited`.
 * - Too new: registered or transferred in the last 60 days (ICANN's rule).
 *
 * The transfer code itself can only be checked by the registrar, on submit;
 * that is what the card hold covers. Every lookup failure lets the transfer
 * through: this only refuses on what it read, never on what it could not.
 */

export const TRANSFER_WAIT_DAYS = 60

export type TransferPreflight =
  | { ok: 'yes' }
  | { ok: 'no'; code: 'dnssec' | 'locked' }
  | { ok: 'no'; code: 'too-new'; days: number }

const DAY_MS = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 5_000
const IANA_BOOTSTRAP = 'https://data.iana.org/rdap/dns.json'
const DOH = 'https://cloudflare-dns.com/dns-query'

type Fetch = typeof fetch

interface RdapDomain {
  status?: unknown
  events?: unknown
  secureDNS?: { delegationSigned?: unknown }
}

let bootstrap: Promise<Map<string, string>> | null = null

/** The registry RDAP base for each ending, from IANA's bootstrap file. */
async function rdapBases(fetchImpl: Fetch): Promise<Map<string, string>> {
  if (!bootstrap) {
    bootstrap = getJson(fetchImpl, IANA_BOOTSTRAP, 'application/json').then((body) => {
      const bases = new Map<string, string>()
      const services = (body as { services?: unknown } | null)?.services
      for (const service of Array.isArray(services) ? services : []) {
        const [tlds, urls] = Array.isArray(service) ? service : []
        const url = Array.isArray(urls) ? urls.find((u) => String(u).startsWith('https://')) ?? urls[0] : null
        if (!url || !Array.isArray(tlds)) continue
        for (const tld of tlds) bases.set(String(tld).toLowerCase(), String(url))
      }
      // A failed read is not cached, so the next check tries again.
      if (!bases.size) bootstrap = null
      return bases
    })
  }
  return bootstrap
}

/** For specs: forget the cached bootstrap file. */
export function resetTransferPreflightCache(): void {
  bootstrap = null
}

async function getJson(fetchImpl: Fetch, url: string, accept: string): Promise<unknown> {
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: accept },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  }
}

/** The registry's RDAP record for `domain`, or null when none answered. */
async function rdapRecord(fetchImpl: Fetch, domain: string): Promise<RdapDomain | null> {
  const tld = domain.slice(domain.lastIndexOf('.') + 1)
  const base = (await rdapBases(fetchImpl)).get(tld)
  if (!base) return null
  const url = `${base.endsWith('/') ? base : `${base}/`}domain/${encodeURIComponent(domain)}`
  const body = await getJson(fetchImpl, url, 'application/rdap+json')
  return body && typeof body === 'object' ? (body as RdapDomain) : null
}

/** Whether DNS has a DS record for `domain` at its parent; null unanswered. */
async function hasDsRecord(fetchImpl: Fetch, domain: string): Promise<boolean | null> {
  const body = (await getJson(
    fetchImpl,
    `${DOH}?name=${encodeURIComponent(domain)}&type=DS`,
    'application/dns-json',
  )) as { Status?: unknown; Answer?: unknown } | null
  if (!body || body.Status !== 0) return null
  const answers = Array.isArray(body.Answer) ? body.Answer : []
  return answers.some((answer) => (answer as { type?: unknown })?.type === 43)
}

/** `client transfer prohibited` and `clientTransferProhibited` alike. */
function statusKey(status: unknown): string {
  return String(status).toLowerCase().replace(/[^a-z]/g, '')
}

const LOCKS = new Set(['clienttransferprohibited', 'servertransferprohibited'])

export async function transferPreflight(
  domain: string,
  options: { fetchImpl?: Fetch; nowMs?: number } = {},
): Promise<TransferPreflight> {
  const fetchImpl = options.fetchImpl ?? fetch
  const nowMs = options.nowMs ?? Date.now()
  const name = domain.trim().toLowerCase()
  const record = await rdapRecord(fetchImpl, name)

  const signed = record?.secureDNS?.delegationSigned
  const dnssec = typeof signed === 'boolean' ? signed : await hasDsRecord(fetchImpl, name)
  if (dnssec === true) return { ok: 'no', code: 'dnssec' }
  if (!record) return { ok: 'yes' }

  const statuses = Array.isArray(record.status) ? record.status.map(statusKey) : []
  if (statuses.some((status) => LOCKS.has(status))) return { ok: 'no', code: 'locked' }

  let latestMs = 0
  for (const event of Array.isArray(record.events) ? record.events : []) {
    const { eventAction, eventDate } = (event ?? {}) as { eventAction?: unknown; eventDate?: unknown }
    const action = String(eventAction ?? '').toLowerCase()
    if (action !== 'registration' && action !== 'transfer') continue
    const atMs = Date.parse(String(eventDate ?? ''))
    if (Number.isFinite(atMs) && atMs > latestMs) latestMs = atMs
  }
  const ageDays = (nowMs - latestMs) / DAY_MS
  if (latestMs && ageDays >= 0 && ageDays < TRANSFER_WAIT_DAYS) {
    return { ok: 'no', code: 'too-new', days: Math.ceil(TRANSFER_WAIT_DAYS - ageDays) }
  }
  return { ok: 'yes' }
}
