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
  SAMPLE_EMAIL_DOMAIN,
  isSampleEmailAddress,
} from '@aglyn/shared-util-email/sample-recipients'
import {
  definePluginServiceContract,
  registerPluginService,
  resolvePluginServices,
} from './plugin-services'

/**
 * Sample data a new site is born with (AGL-4285).
 *
 * A person who opens a new workspace and finds Orders, Inbox, Contacts,
 * Emails and Bookings all empty cannot picture what any of it does. So a new
 * site is seeded with a small, realistic set of records for each feature it
 * runs, every one marked as a sample, and one action takes every sample away.
 *
 * Core names the seam and never a record: each plugin seeds and removes its
 * OWN collections, through a provider registered here, and core runs every
 * provider whose plugin runs on the site. Core never learns what an order or a
 * contact is.
 *
 * ## The marker
 *
 * Every sample record carries {@link SAMPLE_RECORD_FIELD} `=== true`, the same
 * field a guided start's sample products and dataset rows already carry
 * (AGL-4065), so one test — {@link isSampleRecord} — answers for every kind.
 * A record the owner edits and saves becomes theirs: the save clears the
 * field, and removal leaves it alone.
 *
 * Every person in a sample uses an address at {@link SAMPLE_EMAIL_DOMAIN}, a
 * subdomain of one reserved for examples (RFC 2606) that accepts no mail, and
 * a 555-01xx phone number, reserved for fiction. The platform's one mail
 * sender drops any recipient there (`sendEmail`), so a send that got past
 * every plugin's own guard still reaches nobody.
 *
 * ## What a sample never does
 *
 * A sample never sends an email, text or push; never charges, refunds or
 * reaches the payment provider; never counts in usage, billing or analytics;
 * never appears in an export; and never shows on the public site. Seeding
 * writes the records directly, never through a route that notifies or
 * charges, and each plugin's own send, charge, export and count paths refuse
 * a sample with {@link SAMPLE_RECORD_REFUSAL} or skip it.
 *
 * ## Isolation
 *
 * Seeding is a courtesy: it never fails the create. Each provider runs on its
 * own; one that throws is reported through `onError` and the next still runs.
 * Removal runs EVERY registered provider, not only the site's enabled ones, so
 * a feature turned off after the seed still has its samples taken away.
 *
 * Import this module by its own subpath
 * (`@aglyn/aglyn/plugin-manager/plugin-sample-data`); it is not in the barrel.
 */

/** The field every sample record carries, `true`. */
export const SAMPLE_RECORD_FIELD = 'sample' as const

export { SAMPLE_EMAIL_DOMAIN }

/** What a send, charge or export of a sample answers. */
export const SAMPLE_RECORD_REFUSAL =
  'This is sample data, so nothing is sent or charged for it. Remove the sample data, or make your own record, to try it for real.'

/** What the console says about sample data, beside the tag and on the banner. */
export const SAMPLE_DATA_NOTE =
  'Sample data shows how each feature looks with records in it. Nothing in it is ever sent, charged, counted or shown on your live site. Edit a sample to make it yours, or remove all of it at once.'

/** Whether a record is a sample (AGL-4285, AGL-4065). */
export function isSampleRecord(record: { sample?: unknown } | null | undefined): boolean {
  return record?.[SAMPLE_RECORD_FIELD] === true
}

/** Whether an address is a sample person's (at {@link SAMPLE_EMAIL_DOMAIN}). */
export const isSampleEmail = isSampleEmailAddress

/** A number's ten national digits, or `''`. */
const nationalDigits = (phone: unknown): string => {
  const digits = typeof phone === 'string' ? phone.replace(/\D/g, '') : ''
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
}

/**
 * Whether a phone number is a sample person's ({@link SAMPLE_PEOPLE}).
 *
 * Those four numbers exactly, not every 555-01xx number: a text to any other
 * number keeps the answer its provider gives it.
 */
export function isSamplePhone(phone: unknown): boolean {
  const digits = nationalDigits(phone)
  return digits !== '' && Object.values(SAMPLE_PEOPLE).some((person) => nationalDigits(person.phone) === digits)
}

/** A sample person's address: `name@sample.example.com`. */
export function sampleEmail(localPart: string): string {
  const local = localPart.toLowerCase().replace(/[^a-z0-9.]+/g, '.').replace(/^\.+|\.+$/g, '') || 'customer'
  return `${local}@${SAMPLE_EMAIL_DOMAIN}`
}

/** The rows of a list without its samples, for an export, a count or a total. */
export function withoutSampleRecords<T extends { sample?: unknown }>(records: readonly T[]): T[] {
  return records.filter((record) => !isSampleRecord(record))
}

/** A sample person: the same few people appear across every plugin's samples. */
export interface SamplePerson {
  key: string
  name: string
  firstName: string
  lastName: string
  email: string
  phone: string
  company: string
  jobTitle: string
  city: string
  state: string
  postalCode: string
}

const person = (
  key: string,
  firstName: string,
  lastName: string,
  phone: string,
  company: string,
  jobTitle: string,
  city: string,
  state: string,
  postalCode: string,
): SamplePerson => ({
  key,
  name: `Sample: ${firstName} ${lastName}`,
  firstName,
  lastName,
  email: sampleEmail(`${firstName}.${lastName}`),
  phone,
  company,
  jobTitle,
  city,
  state,
  postalCode,
})

/**
 * The sample people, shared so a plugin's sample order and another's sample
 * contact are the same person by address. Every name says "Sample:", every
 * address is at {@link SAMPLE_EMAIL_DOMAIN} and every number is 555-01xx.
 */
export const SAMPLE_PEOPLE = {
  jordan: person('jordan', 'Jordan', 'Lee', '(512) 555-0101', 'Lee Design Co.', 'Owner', 'Austin', 'TX', '78701'),
  priya: person('priya', 'Priya', 'Shah', '(303) 555-0102', 'Northside Events', 'Event manager', 'Denver', 'CO', '80202'),
  marcus: person('marcus', 'Marcus', 'Brown', '(614) 555-0103', 'Brown & Sons Builders', 'Office manager', 'Columbus', 'OH', '43215'),
  elena: person('elena', 'Elena', 'Garcia', '(813) 555-0104', 'Garcia Family Dental', 'Practice manager', 'Tampa', 'FL', '33602'),
} as const

/** The site a sample set is seeded on, and who created it. */
export interface SampleDataSite {
  orgId: string
  hostId: string
  /** The member who created the site: recorded as the samples' author. */
  uid: string
  /** The site's name, for copy such as "Thanks for ordering from …". */
  siteName: string
  /** The clock the samples' dates are counted back from. */
  now: Date
}

/** The records a removal or a count is about. */
export interface SampleDataScope {
  orgId: string
  hostId: string
}

export interface PluginSampleDataProvider {
  /** What the samples are, for the banner: e.g. "Products, orders and quotes". */
  label: string
  /**
   * Writes this plugin's samples on the new site, every one marked, and
   * answers how many it wrote. Writes directly: never through a path that
   * notifies, charges or counts. Must be safe to run twice (a fixed id per
   * record, and a record already there is left alone).
   */
  seed(site: SampleDataSite): Promise<number>
  /**
   * Deletes every record of this plugin's on the site that still carries the
   * marker, and answers how many. A record the owner has made theirs (the
   * marker cleared) is never touched.
   */
  remove(scope: SampleDataScope): Promise<number>
  /** How many of this plugin's samples the site still holds. */
  count?(scope: SampleDataScope): Promise<number>
}

export const PLUGIN_SAMPLE_DATA = definePluginServiceContract<PluginSampleDataProvider>(
  'core.sample-data',
  { multiple: true },
)

/** Registers a plugin's sample-data provider. */
export function registerPluginSampleData(
  impl: PluginSampleDataProvider,
  options: { pluginId: string },
): void {
  registerPluginService(PLUGIN_SAMPLE_DATA, impl, { pluginId: options.pluginId })
}

/**
 * Registers a provider whose code loads with its first seed, removal or
 * count, so a boot that never seeds pays nothing for it.
 */
export function registerLazyPluginSampleData(
  label: string,
  load: () => Promise<PluginSampleDataProvider>,
  options: { pluginId: string },
): void {
  registerPluginSampleData(
    {
      label,
      seed: async (site) => (await load()).seed(site),
      remove: async (scope) => (await load()).remove(scope),
      count: async (scope) => {
        const provider = await load()
        return provider.count ? provider.count(scope) : 0
      },
    },
    options,
  )
}

/** Every provider, once per plugin, in registration order. */
function providers(): Array<{ pluginId: string; impl: PluginSampleDataProvider }> {
  const seen = new Set<string>()
  const out: Array<{ pluginId: string; impl: PluginSampleDataProvider }> = []
  for (const registration of resolvePluginServices(PLUGIN_SAMPLE_DATA)) {
    const pluginId = registration.pluginId ?? ''
    if (!pluginId || seen.has(pluginId)) continue
    seen.add(pluginId)
    out.push({ pluginId, impl: registration.impl })
  }
  return out
}

/** The plugins with a provider, and what each one's samples are. */
export function listPluginSampleData(): Array<{ pluginId: string; label: string }> {
  return providers().map(({ pluginId, impl }) => ({ pluginId, label: impl.label }))
}

/**
 * Seeds every provider whose plugin runs on the new site, and answers how many
 * records each wrote, by plugin id (`null` for one that threw). Never throws.
 */
export async function seedSiteSampleData(
  site: SampleDataSite,
  enabledPluginIds: readonly string[],
  onError: (pluginId: string, error: unknown) => void = () => undefined,
): Promise<Record<string, number | null>> {
  const enabled = new Set(enabledPluginIds)
  const seeded: Record<string, number | null> = {}
  for (const { pluginId, impl } of providers()) {
    if (!enabled.has(pluginId)) continue
    try {
      seeded[pluginId] = await impl.seed(site)
    } catch (error) {
      seeded[pluginId] = null
      onError(pluginId, error)
    }
  }
  return seeded
}

/**
 * Removes every sample on the site, through EVERY provider (a feature turned
 * off since the seed still has its samples taken away), and answers how many
 * each removed, by plugin id (`null` for one that threw). Never throws.
 */
export async function removeSiteSampleData(
  scope: SampleDataScope,
  onError: (pluginId: string, error: unknown) => void = () => undefined,
): Promise<Record<string, number | null>> {
  const removed: Record<string, number | null> = {}
  for (const { pluginId, impl } of providers()) {
    try {
      removed[pluginId] = await impl.remove(scope)
    } catch (error) {
      removed[pluginId] = null
      onError(pluginId, error)
    }
  }
  return removed
}

/** How many samples the site still holds, by plugin id; a provider that cannot count is left out. */
export async function countSiteSampleData(scope: SampleDataScope): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const { pluginId, impl } of providers()) {
    if (!impl.count) continue
    try {
      counts[pluginId] = await impl.count(scope)
    } catch (error) {
      console.error(`[sample-data] ${pluginId} could not count`, error)
    }
  }
  return counts
}

/**
 * What the site doc records about its samples, for the console's banner:
 * written by the seed, taken away by the removal. Core's own field, on the
 * site, so the banner reads one document it already has.
 */
export interface HostSampleDataState {
  seededAtMs: number
  /** The plugins that wrote samples. */
  pluginIds: string[]
  /** What each wrote, in its provider's words ("Contacts"), for the banner, which runs where no provider is registered. */
  labels?: string[]
}

/** The host doc field holding {@link HostSampleDataState}. */
export const HOST_SAMPLE_DATA_FIELD = 'sampleData' as const

/** The site's sample state, or null for a site with none. */
export function readHostSampleData(host: Readonly<Record<string, unknown>> | null | undefined): HostSampleDataState | null {
  const raw = host?.[HOST_SAMPLE_DATA_FIELD] as Partial<HostSampleDataState> | null | undefined
  if (!raw || typeof raw !== 'object' || typeof raw.seededAtMs !== 'number') return null
  const pluginIds = Array.isArray(raw.pluginIds) ? raw.pluginIds.filter((id): id is string => typeof id === 'string') : []
  const labels = Array.isArray(raw.labels) ? raw.labels.filter((label): label is string => typeof label === 'string') : []
  return pluginIds.length ? { seededAtMs: raw.seededAtMs, pluginIds, ...(labels.length ? { labels } : {}) } : null
}
