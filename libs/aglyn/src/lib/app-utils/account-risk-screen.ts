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

/*==========================================
 * THE ACCOUNT SCREEN (AGL-4267).
 *
 * The page screen and the outbound screen judge CONTENT, so an actor who
 * has built nothing yet passes both: on 2026-12-02 a workspace and site
 * named "depop", from a hosting company's IP, with a throwaway-looking
 * account, an untouched starter page and an empty campaign draft, was held
 * only because a person's daily sweep happened to run. This screen judges
 * the ACCOUNT and the NAMES it chose instead, the way that sweep did:
 *
 *  - a workspace or site name that IS a brand, or a typosquat of one
 *    (`vlnted` for Vinted: letter swaps are folded before the brand list is
 *    read);
 *  - a name built from lure words ("secure-document", "verify-account");
 *  - a sign-in IP the operator lists as known-bad, or one on the same
 *    network as an account the operator banned;
 *  - a sign-in IP on a network the operator lists as a hosting provider;
 *  - an identity that looks thrown away: a random-looking address, or a
 *    display name that shares nothing with it.
 *
 * Pure: the caller reads the records and passes them in, so the rules are
 * testable and identical on every install. No operator's data lives here —
 * the known-bad and hosting lists come from `platformSettings/accountScreen`
 * — so a self-hosted install runs the same screen with its own lists, or
 * with none, where the name and identity signals still apply.
 *
 * ## Verdicts
 *
 * - `hold`: a strong signal (a known-bad IP or a banned network), or a
 *   brand-name workspace or site together with a second signal. The caller
 *   places a precautionary `security` hold; a person decides ban or release.
 * - `review`: something a person should look at, but not enough to lock a
 *   stranger out on: a brand name alone, or two soft signals.
 * - `clear`: nothing.
 *
 * Never `abuse`. A screen is not a person, and `abuse` is a permanent ban.
 *=========================================*/

import {
  PHISHING_SCREEN_BRANDS,
  PLATFORM_PHISHING_BRAND_ID,
  type PhishingScreenBrand,
} from '@aglyn/shared-util-email/outbound-phishing-screen'

/** How heavily one signal counts. */
export type AccountScreenStrength = 'strong' | 'brand' | 'soft'

export type AccountScreenSignalCode =
  | 'known-bad-ip'
  | 'banned-network'
  | 'brand-name'
  | 'brand-typosquat'
  | 'brand-mention'
  | 'lure-name'
  | 'hosting-ip'
  | 'throwaway-identity'

export interface AccountScreenSignal {
  code: AccountScreenSignalCode
  strength: AccountScreenStrength
  /** In the words staff read on the abuse row. */
  detail: string
}

export type AccountScreenVerdict = 'hold' | 'review' | 'clear'

export interface AccountScreenInput {
  /** The workspace's display name. */
  workspaceName: string | null
  /** Each site's display name. */
  siteNames: readonly string[]
  /** Each site's subdomain label. */
  subdomains: readonly string[]
  /** The owner account's address and display name. */
  email: string | null
  displayName: string | null
  /** The owner account's sign-in addresses. */
  ips: readonly string[]
  /** Known-bad addresses or prefixes (`2.27.243.`, `45.154.138.7`). */
  knownBadIpPrefixes?: readonly string[]
  /** Networks (see {@link ipNetwork}) an operator-banned account signed in from. */
  bannedNetworks?: ReadonlySet<string> | readonly string[]
  /** Hosting-provider address prefixes. */
  hostingIpPrefixes?: readonly string[]
  /** Brand ids this workspace owns, so the brand's own workspace is not flagged. */
  ownedBrandIds?: readonly string[]
}

export interface AccountScreenResult {
  verdict: AccountScreenVerdict
  signals: AccountScreenSignal[]
}

/**
 * The network an address belongs to, for "same network as a banned account":
 * the /24 of an IPv4 address, the /48 of an IPv6 one. Null for anything that
 * is not an address.
 */
export function ipNetwork(ip: string): string | null {
  const value = String(ip ?? '').trim().toLowerCase()
  if (!value) return null
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return value.split('.').slice(0, 3).join('.')
  if (value.includes(':')) {
    const groups = value.split(':').filter((group) => group.length > 0)
    return groups.length >= 3 ? groups.slice(0, 3).join(':') : null
  }
  return null
}

function matchesPrefix(ip: string, prefixes: readonly string[] | undefined): string | null {
  const value = String(ip ?? '').trim().toLowerCase()
  if (!value || !prefixes?.length) return null
  for (const raw of prefixes) {
    const prefix = String(raw ?? '').trim().toLowerCase()
    if (prefix && value.startsWith(prefix)) return prefix
  }
  return null
}

/**
 * Lure words a name is built from. A single one is ordinary ("Review
 * Studio", "Secure Storage Co."); the signal is a name made of them.
 */
const LURE_WORDS = new Set([
  'secure', 'security', 'document', 'documents', 'doc', 'docs', 'file', 'files',
  'shared', 'share', 'portal', 'login', 'signin', 'logon', 'verify',
  'verification', 'verified', 'account', 'accounts', 'update', 'updates',
  'confirm', 'confirmation', 'unlock', 'suspend', 'suspended', 'recovery',
  'restore', 'support', 'helpdesk', 'webmail', 'mailbox', 'mail', 'invoice',
  'invoices', 'payment', 'payments', 'billing', 'refund', 'refunds', 'claim',
  'prize', 'reward', 'rewards', 'giveaway', 'wallet', 'airdrop', 'auth',
  'review', 'reviews', 'notice', 'alert', 'team', 'service', 'center',
  'centre', 'official', 'office', 'access',
])

/** Words that make a name claim to act FOR a brand, beside it. */
const IMPERSONATION_WORDS = new Set([
  'support', 'help', 'helpdesk', 'login', 'signin', 'verify', 'verification',
  'secure', 'security', 'account', 'accounts', 'official', 'team', 'service',
  'billing', 'payment', 'payments', 'refund', 'review', 'reviews', 'seller',
  'sellers', 'order', 'orders', 'wallet', 'update', 'claim', 'auth', 'id',
])

/** Words that say nothing about a name: "Depop Shop" is still "Depop". */
const FILLER_WORDS = new Set([
  'the', 'my', 'our', 'a', 'an', 'shop', 'store', 'app', 'site', 'web', 'online',
  'co', 'inc', 'llc', 'ltd', 'hq', 'page', 'home', 'com', 'net', 'org',
])

/** A name's words, lower-cased, split on everything that is not a letter or digit. */
function words(name: string): string[] {
  return String(name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * The spellings a word could be read as once a typosquat's swaps are undone:
 * digits for letters (`paypa1`), `l`/`1`/`|` for `i` and back (`vlnted`),
 * `rn` for `m`, `vv` for `w`. Each variant swaps in one direction only, so
 * the set stays small.
 */
export function typosquatReadings(word: string): string[] {
  const base = word
    .replace(/0/g, 'o')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/\$/g, 's')
  const readings = new Set<string>([
    base,
    base.replace(/[1l|]/g, 'i'),
    base.replace(/[1i|]/g, 'l'),
    base.replace(/rn/g, 'm'),
    base.replace(/vv/g, 'w'),
    base.replace(/[1l|]/g, 'i').replace(/rn/g, 'm'),
  ])
  readings.delete(word)
  return [...readings]
}

/** The words a brand answers to in a NAME: its id and its single-word host tokens. */
function brandWords(brand: PhishingScreenBrand): string[] {
  return [...new Set([brand.id, ...brand.hostTokens].filter((token) => /^[a-z0-9]+$/.test(token)))]
}

interface BrandInName {
  brand: PhishingScreenBrand
  /** The word in the name, as written. */
  written: string
  typosquat: boolean
  /** The name is the brand, with nothing but filler beside it. */
  bare: boolean
  /** An impersonation word sits beside the brand ("depop-support"). */
  impersonating: boolean
}

/**
 * The brand a name wears, or null. A brand that is an ordinary word
 * (`apple`, `amazon`) counts only as the WHOLE name: "Apple Pie Bakery" is
 * not Apple. The platform's own brand is left to the subdomain rules, which
 * already refuse it.
 */
export function brandInName(name: string, ownedBrandIds: readonly string[] = []): BrandInName | null {
  const parts = words(name)
  if (!parts.length) return null
  const joined = parts.join('')
  const meaningful = parts.filter((part) => !FILLER_WORDS.has(part))
  for (const brand of PHISHING_SCREEN_BRANDS) {
    if (brand.id === PLATFORM_PHISHING_BRAND_ID || ownedBrandIds.includes(brand.id)) continue
    const tokens = brandWords(brand)
    const candidates: Array<{ word: string; typosquat: boolean; index: number }> = []
    parts.forEach((part, index) => {
      candidates.push({ word: part, typosquat: false, index })
      for (const reading of typosquatReadings(part)) candidates.push({ word: reading, typosquat: true, index })
    })
    // A name that runs the brand into another word: "depopsupport".
    if (parts.length === 1) {
      for (const token of tokens) {
        if (joined !== token && joined.startsWith(token) && IMPERSONATION_WORDS.has(joined.slice(token.length))) {
          return { brand, written: parts[0] as string, typosquat: false, bare: false, impersonating: true }
        }
      }
    }
    for (const candidate of candidates) {
      if (!tokens.includes(candidate.word)) continue
      const others = meaningful.filter((_, index) => index !== meaningful.indexOf(parts[candidate.index] as string))
      const bare = others.length === 0
      if (brand.wordToken && !bare) continue
      const impersonating = parts.some((part) => IMPERSONATION_WORDS.has(part))
      return {
        brand,
        written: parts[candidate.index] as string,
        typosquat: candidate.typosquat,
        bare,
        impersonating,
      }
    }
  }
  return null
}

/** Is the name built from lure words, two or more of them? */
export function lureWordsInName(name: string): string[] {
  const found = words(name).filter((part) => LURE_WORDS.has(part))
  return found.length >= 2 ? [...new Set(found)] : []
}

const VOWELS = /[aeiouy]/

/** Does a word look typed at random: long consonant runs, no vowel at all? */
function looksRandom(word: string): boolean {
  const letters = word.replace(/[^a-z]/g, '')
  if (letters.length < 5) return false
  if (!VOWELS.test(letters)) return true
  return /[^aeiouy]{5,}/.test(letters)
}

/**
 * Does the identity look thrown away? A random-looking local part
 * (`zufendsk` is not; `xkqwrtzp` is), three or more digits in it, or a
 * display name that shares nothing with the address. Weak on its own — many
 * real people sign up with an old address — so it only ever adds weight.
 */
export function throwawayIdentity(email: string | null, displayName: string | null): string | null {
  const local = String(email ?? '').split('@')[0]?.toLowerCase() ?? ''
  if (!local) return null
  if (/\d{3,}/.test(local)) return `the address ${local}@… carries a run of digits`
  if (looksRandom(local)) return `the address ${local}@… looks typed at random`
  const nameWords = words(displayName ?? '').filter((part) => part.length >= 3)
  if (!nameWords.length) return null
  const compact = local.replace(/[^a-z]/g, '')
  const shared = nameWords.some(
    (part) => compact.includes(part.slice(0, 3)) || part.includes(compact.slice(0, 3)),
  )
  if (!shared) return `the display name "${displayName}" shares nothing with the address ${local}@…`
  return null
}

/** Screen one workspace's account and names. */
export function screenAccount(input: AccountScreenInput): AccountScreenResult {
  const signals: AccountScreenSignal[] = []
  const banned =
    input.bannedNetworks instanceof Set
      ? input.bannedNetworks
      : new Set<string>((input.bannedNetworks as readonly string[] | undefined) ?? [])

  for (const ip of new Set(input.ips.map((value) => String(value ?? '').trim()).filter(Boolean))) {
    const bad = matchesPrefix(ip, input.knownBadIpPrefixes)
    if (bad) {
      signals.push({ code: 'known-bad-ip', strength: 'strong', detail: `Signed in from ${ip}, on the known-bad list (${bad}).` })
      continue
    }
    const network = ipNetwork(ip)
    if (network && banned.has(network)) {
      signals.push({
        code: 'banned-network',
        strength: 'strong',
        detail: `Signed in from ${ip}, on the same network as an account banned for abuse.`,
      })
      continue
    }
    const hosting = matchesPrefix(ip, input.hostingIpPrefixes)
    if (hosting) {
      signals.push({
        code: 'hosting-ip',
        strength: 'soft',
        detail: `Signed in from ${ip}, a hosting provider's network (${hosting}), not a home or mobile connection.`,
      })
    }
  }

  const names = [
    ...(input.workspaceName ? [{ kind: 'workspace', name: input.workspaceName }] : []),
    ...input.siteNames.filter(Boolean).map((name) => ({ kind: 'site', name })),
    ...input.subdomains.filter(Boolean).map((name) => ({ kind: 'address', name })),
  ]
  const seenBrand = new Set<string>()
  for (const { kind, name } of names) {
    const found = brandInName(name, input.ownedBrandIds)
    if (found && !seenBrand.has(found.brand.id)) {
      seenBrand.add(found.brand.id)
      const what = `The ${kind} name "${name}"`
      if (found.typosquat) {
        signals.push({
          code: 'brand-typosquat',
          strength: 'brand',
          detail: `${what} is a typosquat of ${found.brand.label} ("${found.written}").`,
        })
      } else if (found.bare || found.impersonating) {
        signals.push({
          code: 'brand-name',
          strength: 'brand',
          detail: found.bare
            ? `${what} is the brand ${found.brand.label}.`
            : `${what} pairs ${found.brand.label} with a word that claims to act for it.`,
        })
      } else {
        signals.push({
          code: 'brand-mention',
          strength: 'soft',
          detail: `${what} mentions ${found.brand.label}.`,
        })
      }
    }
    const lure = lureWordsInName(name)
    if (lure.length && !signals.some((signal) => signal.code === 'lure-name')) {
      signals.push({ code: 'lure-name', strength: 'soft', detail: `The ${kind} name "${name}" is built from lure words (${lure.join(', ')}).` })
    }
  }

  const throwaway = throwawayIdentity(input.email, input.displayName)
  if (throwaway) {
    signals.push({ code: 'throwaway-identity', strength: 'soft', detail: `The account looks thrown away: ${throwaway}.` })
  }

  return { verdict: verdictFor(signals), signals }
}

/** The verdict a set of signals reaches. See the module header. */
export function verdictFor(signals: readonly AccountScreenSignal[]): AccountScreenVerdict {
  if (signals.some((signal) => signal.strength === 'strong')) return 'hold'
  const brand = signals.some((signal) => signal.strength === 'brand')
  const soft = signals.filter((signal) => signal.strength === 'soft').length
  if (brand && soft >= 1) return 'hold'
  if (brand || soft >= 2) return 'review'
  return 'clear'
}

/** The signals, as one paragraph for an abuse row or an alert. */
export function describeAccountScreenSignals(signals: readonly AccountScreenSignal[]): string {
  return signals.map((signal) => signal.detail).join(' ')
}
