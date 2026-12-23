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
  ADS_TXT_FILES,
  adsTxtFor,
  adsTxtKindForPath,
  normalizeAdsTxt,
  parseAdsTxtKind,
} from './ads-txt'

const ADMOB_LINE = 'google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0'

describe('ads.txt and app-ads.txt', () => {
  describe('normalizeAdsTxt', () => {
    it('has nothing to serve for an absent or blank value', () => {
      for (const value of [undefined, null, 42, {}, '', '   ', '\n\r\n\t\n']) {
        expect(normalizeAdsTxt(value)).toBeNull()
      }
    })

    it('serves a single pasted line with one trailing newline', () => {
      expect(normalizeAdsTxt(ADMOB_LINE)).toBe(`${ADMOB_LINE}\n`)
    })

    it('keeps the interior exactly, comments and blank lines included', () => {
      const text = [
        '# ad sellers',
        ADMOB_LINE,
        '',
        'contact=ads@example.com',
      ].join('\n')
      expect(normalizeAdsTxt(text)).toBe(`${text}\n`)
    })

    it('tidies only the edges: line endings, surrounding blank lines, trailing spaces', () => {
      expect(
        normalizeAdsTxt(`\r\n  \r\n${ADMOB_LINE}   \r\nother.com, 1, RESELLER\t\r\n\r\n`),
      ).toBe(`${ADMOB_LINE}\nother.com, 1, RESELLER\n`)
    })
  })

  describe('adsTxtFor', () => {
    it('reads each file from its own field', () => {
      const host = { seo: { appAdsTxt: ADMOB_LINE, adsTxt: 'ads.com, 1, DIRECT' } }
      expect(adsTxtFor(host, 'app-ads')).toBe(`${ADMOB_LINE}\n`)
      expect(adsTxtFor(host, 'ads')).toBe('ads.com, 1, DIRECT\n')
    })

    it('has no file for a host without the field', () => {
      expect(adsTxtFor(null, 'app-ads')).toBeNull()
      expect(adsTxtFor({}, 'ads')).toBeNull()
      expect(adsTxtFor({ seo: { appAdsTxt: ADMOB_LINE } }, 'ads')).toBeNull()
    })

    it('is not switched off by the search controls', () => {
      // An ad network checking a seller list is not indexing the site.
      const host = {
        seo: { appAdsTxt: ADMOB_LINE, discourageSearchEngines: true },
        preview: true,
      }
      expect(adsTxtFor(host, 'app-ads')).toBe(`${ADMOB_LINE}\n`)
    })
  })

  it('names the two public paths, and maps each back to its file', () => {
    expect(ADS_TXT_FILES['app-ads'].path).toBe('/app-ads.txt')
    expect(ADS_TXT_FILES.ads.path).toBe('/ads.txt')
    expect(adsTxtKindForPath('/app-ads.txt')).toBe('app-ads')
    expect(adsTxtKindForPath('/ads.txt')).toBe('ads')
    for (const other of ['/robots.txt', '/ads', '/blog/ads.txt', '/app-ads.txt/']) {
      expect(adsTxtKindForPath(other)).toBeNull()
    }
  })

  it('accepts only the two file names from a header or query', () => {
    expect(parseAdsTxtKind('app-ads')).toBe('app-ads')
    expect(parseAdsTxtKind('ads')).toBe('ads')
    for (const other of [null, undefined, '', 'robots', 'ADS', 42]) {
      expect(parseAdsTxtKind(other)).toBeNull()
    }
  })
})
