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
 * The type an email is set in: a site's own fonts, named first, with the
 * fonts every mail client has behind them.
 *
 * An inbox loads no web font the way a page does (Gmail and Outlook drop
 * `@font-face` outright), so naming the site's family is what lets a reader
 * who has it, or a client that can find it, see the brand's type, and the
 * web-safe tail is what everyone else gets: the same kind of face, never the
 * browser's default serif. A condensed family falls back to a condensed one.
 *
 * Every name is checked as it is read, so nothing that could step outside a
 * `style` attribute is ever written; names are single-quoted because the
 * attribute itself is double-quoted.
 */

/** What every email was set in before a theme could name a font; still the stack with no theme. */
export const EMAIL_DEFAULT_FONT_STACK = 'Helvetica, Arial, sans-serif'

/** The broad kind of a font, as a theme's font entry names it. */
export type EmailFontCategory = 'sans-serif' | 'serif' | 'monospace' | 'display' | 'handwriting'

const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
  '-apple-system',
  'blinkmacsystemfont',
  'inherit',
  'initial',
  'unset',
])

/** The web-safe faces each fallback already names, left out of the named part so none is listed twice. */
const WEB_SAFE_FAMILIES: ReadonlySet<string> = new Set([
  'helvetica',
  'helvetica neue',
  'arial',
  'arial narrow',
  'georgia',
  'times',
  'times new roman',
  'courier',
  'courier new',
])

/** A family name a style attribute can carry as written. */
const SAFE_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/

const SANS_TAIL = 'Helvetica, Arial, sans-serif'
const CONDENSED_TAIL = "'Arial Narrow', Helvetica, Arial, sans-serif"
const SERIF_TAIL = "Georgia, 'Times New Roman', Times, serif"
const MONO_TAIL = "'Courier New', Courier, monospace"

/**
 * The named families of a CSS font stack (`"Barlow", sans-serif` →
 * `['Barlow']`), quotes stripped, generic keywords and anything unsafe left
 * out, and the generic keyword it ends on, if any.
 */
export function parseEmailFontStack(stack: unknown): {
  families: string[]
  generic?: string
} {
  if (typeof stack !== 'string') return { families: [] }
  const families: string[] = []
  let generic: string | undefined
  for (const raw of stack.split(',')) {
    const name = raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim()
    if (!name) continue
    const lower = name.toLowerCase()
    if (GENERIC_FAMILIES.has(lower)) {
      generic ??= lower
      continue
    }
    if (SAFE_FAMILY.test(name) && !families.some((f) => f.toLowerCase() === lower)) {
      families.push(name)
    }
  }
  return { families, ...(generic ? { generic } : {}) }
}

/**
 * The `font-family` value for an email: the stack's own families (two at
 * most) then the web-safe faces of the same kind. With nothing to name,
 * {@link EMAIL_DEFAULT_FONT_STACK}, so mail with no theme is set as before.
 */
export function emailFontStack(
  stack: unknown,
  category?: EmailFontCategory | string | null,
): string {
  const { families, generic } = parseEmailFontStack(stack)
  const named = families
    .filter((family) => !WEB_SAFE_FAMILIES.has(family.toLowerCase()))
    .slice(0, 2)
  if (!named.length) return EMAIL_DEFAULT_FONT_STACK
  const kind = generic ?? category ?? 'sans-serif'
  const condensed = named.some((family) => /condensed|narrow|compressed/i.test(family))
  const tail =
    kind === 'serif' || kind === 'ui-serif'
      ? SERIF_TAIL
      : kind === 'monospace' || kind === 'ui-monospace'
        ? MONO_TAIL
        : condensed
          ? CONDENSED_TAIL
          : SANS_TAIL
  return `${named.map((family) => `'${family}'`).join(', ')}, ${tail}`
}
