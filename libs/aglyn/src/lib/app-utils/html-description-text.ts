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
 * The words of a product description an app or service wrote in HTML, as
 * the store's plain text, which is how a product page shows a description:
 * paragraphs, headings and line breaks kept, list items as lines, a table's
 * rows as lines with their cells apart (a size chart stays readable), tags
 * and entities gone.
 */
export function htmlDescriptionToText(html: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return String(html ?? '')
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    // A size table stays a table a shopper can read: one row a line, cells apart.
    .replace(/<\s*\/\s*t[dh]\s*>\s*(?=<\s*t[dh][\s>])/gi, ' · ')
    .replace(/<\s*\/\s*tr\s*>/gi, '\n')
    .replace(/<\s*(h[1-6]|p|div|table|ul|ol)(\s[^>]*)?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|ul|ol|h[1-6]|table)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
      if (code[0] === '#') {
        const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
        return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : ''
      }
      return named[code.toLowerCase()] ?? entity
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Whether a description carries HTML markup, so it needs {@link htmlDescriptionToText}. */
export function looksLikeHtml(text: string): boolean {
  return /<\s*\/?\s*(p|br|div|span|h[1-6]|ul|ol|li|table|tr|td|th|strong|em|b|i|a)(\s[^>]*)?\s*\/?>/i.test(text)
}
