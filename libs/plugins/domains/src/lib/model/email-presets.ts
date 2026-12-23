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
  invalidDnsRecordFields,
  normalizeRecordName,
  toRegistrarRecord,
  type DnsRecordInput,
  type RegistrarDnsRecord,
} from './dns-records'

/*
 * ONE-CLICK EMAIL SETUP (AGL-4319): the DNS records an email provider asks
 * for, written in one confirm instead of one form each. Only the values each
 * provider publishes for every customer are here; anything that differs per
 * account (Google's and Microsoft's own verification TXT, and Microsoft's
 * mail server name, which its setup page shows) is still the owner's to copy
 * from that provider, and the dialog says so.
 *
 * Pure, so the dialog shows exactly the plan the route then carries out.
 */

export const EMAIL_PROVIDERS = ['google-workspace', 'microsoft-365'] as const
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number]

export const EMAIL_PROVIDER_LABELS: Record<EmailProvider, string> = {
  'google-workspace': 'Google Workspace',
  'microsoft-365': 'Microsoft 365',
}

/** A record as the registrar lists it: all the plan needs to see. */
export interface ExistingRecord {
  id: string
  type: string
  name: string
  value: string
}

export interface EmailSetupPlan {
  /** Records to write, in order. */
  add: RegistrarDnsRecord[]
  /** Mail (MX) records at the domain itself that the new ones replace. */
  replace: ExistingRecord[]
  /** Records left alone because the domain already has one of that kind. */
  kept: { reason: 'spf-exists' | 'autodiscover-exists'; record: ExistingRecord }[]
}

/** The setup's inputs; `mailServer` is Microsoft 365's, from its setup page. */
export interface EmailSetupRequest {
  provider: EmailProvider
  mailServer?: string
}

const SPF_PREFIX = /^"?v=spf1(\s|"?$)/i

/** Whether a TXT value is an SPF policy. A domain may publish only one. */
export function isSpfRecord(record: { type: string; value: string }): boolean {
  return record.type === 'TXT' && SPF_PREFIX.test(record.value.trim())
}

/**
 * The records each provider publishes for every customer, as the editor's
 * own inputs, so they pass through the same validation as a hand-typed one.
 */
function providerRecords(request: EmailSetupRequest): { mx: DnsRecordInput[]; spf: string; autodiscover: DnsRecordInput | null } {
  if (request.provider === 'google-workspace') {
    return {
      mx: [{ type: 'MX', name: '', value: 'smtp.google.com', priority: 1 }],
      spf: 'v=spf1 include:_spf.google.com ~all',
      autodiscover: null,
    }
  }
  return {
    mx: [{ type: 'MX', name: '', value: String(request.mailServer ?? '').trim(), priority: 0 }],
    spf: 'v=spf1 include:spf.protection.outlook.com -all',
    autodiscover: { type: 'CNAME', name: 'autodiscover', value: 'autodiscover.outlook.com' },
  }
}

/**
 * The fields the request is missing, by name: `provider`, or Microsoft 365's
 * `mailServer` when it is empty or not a host name.
 */
export function invalidEmailSetup(request: Partial<EmailSetupRequest>, domain: string): string[] {
  if (!request.provider || !EMAIL_PROVIDERS.includes(request.provider)) return ['provider']
  const { mx } = providerRecords(request as EmailSetupRequest)
  return mx.some((record) => invalidDnsRecordFields(record, domain).length) ? ['mailServer'] : []
}

/**
 * What the setup writes, replaces and leaves alone, given the domain's
 * current records. Validate the request first.
 *
 * - Mail records at the domain itself are replaced: mail split across two
 *   providers' servers reaches whichever answers first, so mail goes missing.
 * - An existing SPF policy is kept and named, never doubled: two SPF records
 *   make receiving servers fail both, which sends the domain's mail to spam.
 * - An existing `autodiscover` record is kept and named.
 */
export function planEmailSetup(
  request: EmailSetupRequest,
  domain: string,
  existing: readonly ExistingRecord[],
): EmailSetupPlan {
  const records = providerRecords(request)
  const atApex = (record: ExistingRecord) => normalizeRecordName(record.name, domain) === ''
  const replace = existing.filter((record) => record.type === 'MX' && atApex(record))
  const kept: EmailSetupPlan['kept'] = []
  const add = records.mx.map((record) => toRegistrarRecord(record, domain))

  const spf = existing.find((record) => atApex(record) && isSpfRecord(record))
  if (spf) kept.push({ reason: 'spf-exists', record: spf })
  else add.push(toRegistrarRecord({ type: 'TXT', name: '', value: records.spf }, domain))

  if (records.autodiscover) {
    const taken = existing.find(
      (record) => normalizeRecordName(record.name, domain) === 'autodiscover' && record.type !== 'TXT',
    )
    if (taken) kept.push({ reason: 'autodiscover-exists', record: taken })
    else add.push(toRegistrarRecord(records.autodiscover, domain))
  }
  return { add, replace, kept }
}

/** A record the plan writes, in a line the dialog shows. */
export function describePlannedRecord(record: RegistrarDnsRecord, domain: string): string {
  const host = record.name ? `${record.name}.${domain}` : domain
  if (record.type === 'MX') return `Mail server for ${host}: ${record.value}`
  if (record.type === 'CNAME') return `${host} points to ${record.value}`
  return `Text record on ${host}: ${record.value}`
}
