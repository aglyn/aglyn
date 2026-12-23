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

/**
 * Where every sample person's mail goes: nowhere (AGL-4285).
 *
 * A new site is seeded with sample orders, quotes, contacts and form
 * messages so its screens are not empty. Every person in them has an address
 * at {@link SAMPLE_EMAIL_DOMAIN}, a subdomain of a domain reserved for
 * examples (RFC 2606) that accepts no mail. `sendEmail` drops any recipient
 * there before a provider is asked, so a receipt, a quote, a campaign or a
 * reply sent to a sample reaches no one and costs nothing, whichever plugin
 * sent it and whether or not that plugin remembered to check.
 *
 * A subdomain rather than the bare reserved domain, because the bare one is
 * every spec's placeholder address and those must keep reaching the stubbed
 * provider.
 */
export const SAMPLE_EMAIL_DOMAIN = 'sample.example.com'

/** Whether an address belongs to a sample person. */
export function isSampleEmailAddress(address: unknown): boolean {
  if (typeof address !== 'string') return false
  const trimmed = address.trim().toLowerCase()
  const angle = trimmed.match(/<([^>]+)>/)
  const bare = (angle ? angle[1] : trimmed).trim()
  const at = bare.lastIndexOf('@')
  return at > 0 && bare.slice(at + 1) === SAMPLE_EMAIL_DOMAIN
}
