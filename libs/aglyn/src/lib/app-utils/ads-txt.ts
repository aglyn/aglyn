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
 * Authorized ad sellers: `/ads.txt` and `/app-ads.txt` at a site's root.
 *
 * Both are IAB Tech Lab files that an ad network fetches from the origin to
 * check who may sell a publisher's inventory. `ads.txt` answers for a website;
 * `app-ads.txt` answers for a mobile app, and is fetched from the developer
 * website its store listing names. AdMob, for one, limits serving on an app
 * until that file exists there and names its publisher id.
 *
 * The site owner pastes the lines their ad network gives them. The text is
 * served as it was pasted, because these lines are a contract with somebody
 * else's crawler and a platform that rewrote them would be guessing at a
 * format it does not own. Only the edges are tidied: line endings become
 * `\n`, the blank lines and trailing spaces around the whole file go, and the
 * file ends in one newline.
 *
 * Neither file is about search, so a site that discourages search engines or
 * is in preview still publishes them: an ad network checking a seller list is
 * not indexing the site.
 */

/** The two files, by the key the host record stores each under `seo`. */
export const ADS_TXT_FILES = {
  'app-ads': { path: '/app-ads.txt', field: 'appAdsTxt' },
  ads: { path: '/ads.txt', field: 'adsTxt' },
} as const

export type AdsTxtKind = keyof typeof ADS_TXT_FILES

/**
 * The request header the tenant middleware names the asked-for file in when
 * it rewrites either path to the one route that serves both. A header,
 * because a rewrite target's query does not reach a route handler (AGL-1501).
 */
export const ADS_TXT_KIND_HEADER = 'x-aglyn-ads-txt'

/** Which file a public path asks for, or `null` for any other path. */
export function adsTxtKindForPath(pathname: string): AdsTxtKind | null {
  for (const kind of Object.keys(ADS_TXT_FILES) as AdsTxtKind[]) {
    if (ADS_TXT_FILES[kind].path === pathname) return kind
  }
  return null
}

/** A file name from a header or query, or `null` when it names neither. */
export function parseAdsTxtKind(value: unknown): AdsTxtKind | null {
  return value === 'app-ads' || value === 'ads' ? value : null
}

/**
 * The most characters either file may hold. Real files are a few lines for a
 * small publisher and a few thousand for a large one; this is room for the
 * large one while keeping the text a modest part of the site document.
 */
export const ADS_TXT_MAX_LENGTH = 100_000

/** The host fields this module reads. */
export interface AdsTxtHost {
  seo?: {
    /** `/app-ads.txt` as the owner pasted it. Absent or blank: no file. */
    appAdsTxt?: string | null
    /** `/ads.txt` as the owner pasted it. Absent or blank: no file. */
    adsTxt?: string | null
  } | null
}

/**
 * The text as it is served, or `null` when there is nothing to serve.
 *
 * Interior lines are kept exactly, blank lines and comments included; see the
 * module note for what is tidied and why nothing else is.
 */
export function normalizeAdsTxt(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!lines.length) return null
  return lines.map((line) => line.replace(/[ \t]+$/, '')).join('\n') + '\n'
}

/** The body of one of the two files for a host, or `null` when it has none. */
export function adsTxtFor(
  host: AdsTxtHost | null | undefined,
  kind: AdsTxtKind,
): string | null {
  return normalizeAdsTxt(host?.seo?.[ADS_TXT_FILES[kind].field])
}
