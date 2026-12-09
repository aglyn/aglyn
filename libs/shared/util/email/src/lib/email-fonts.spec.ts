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

import { renderEmailHtml } from './email-render'
import {
  EMAIL_DEFAULT_FONT_STACK,
  emailFontStack,
  parseEmailFontStack,
} from './email-fonts'

describe('emailFontStack', () => {
  it('keeps the old stack when a theme names no font', () => {
    expect(emailFontStack(undefined)).toBe(EMAIL_DEFAULT_FONT_STACK)
    expect(emailFontStack('')).toBe(EMAIL_DEFAULT_FONT_STACK)
    expect(emailFontStack('sans-serif')).toBe(EMAIL_DEFAULT_FONT_STACK)
    expect(emailFontStack('Arial, Helvetica, sans-serif')).toBe(EMAIL_DEFAULT_FONT_STACK)
  })

  it('names the site’s family first, then web-safe faces of the same kind', () => {
    expect(emailFontStack('"Barlow", sans-serif')).toBe("'Barlow', Helvetica, Arial, sans-serif")
    expect(emailFontStack("'Lora', serif")).toBe("'Lora', Georgia, 'Times New Roman', Times, serif")
    expect(emailFontStack('"Lora"', 'serif')).toBe("'Lora', Georgia, 'Times New Roman', Times, serif")
    expect(emailFontStack('"Fira Code", monospace')).toBe("'Fira Code', 'Courier New', Courier, monospace")
  })

  it('falls a condensed family back to a condensed face', () => {
    expect(emailFontStack('"Barlow Condensed", sans-serif')).toBe(
      "'Barlow Condensed', 'Arial Narrow', Helvetica, Arial, sans-serif",
    )
  })

  it('writes nothing that could leave a style attribute', () => {
    const stack = emailFontStack('"Evil;color:red", x"><script>, "Inter", sans-serif')
    expect(stack).toBe("'Inter', Helvetica, Arial, sans-serif")
    expect(parseEmailFontStack('a"b, Inter').families).toEqual(['Inter'])
  })
})

describe('renderEmailHtml with a theme’s fonts', () => {
  const nodes = {
    root: { componentId: 'div', nodes: ['h', 'p', 'b'] },
    h: { componentId: 'emailText', props: { variant: 'heading', children: 'Hello' } },
    p: { componentId: 'emailText', props: { variant: 'body', children: 'Body copy' } },
    b: { componentId: 'emailButton', props: { children: 'Go', href: 'https://example.com' } },
  }

  it('sets headings in the heading face and the rest in the body face', () => {
    const { html } = renderEmailHtml({
      nodes: nodes as never,
      sanitize: (value) => value,
      fontFamily: '"Barlow", sans-serif',
      headingFontFamily: '"Barlow Condensed", sans-serif',
    })
    expect(html).toContain(
      "font-family:'Barlow Condensed', 'Arial Narrow', Helvetica, Arial, sans-serif;font-size:28px",
    )
    expect(html).toContain("font-family:'Barlow', Helvetica, Arial, sans-serif;font-size:15px;font-weight:400")
    expect(html).not.toContain(`font-family:${EMAIL_DEFAULT_FONT_STACK}`)
  })

  it('sets headings in the body face when the theme names no heading face', () => {
    const { html } = renderEmailHtml({
      nodes: nodes as never,
      sanitize: (value) => value,
      fontFamily: '"Barlow", sans-serif',
    })
    expect(html).toContain("font-family:'Barlow', Helvetica, Arial, sans-serif;font-size:28px")
  })

  it('is unchanged with no theme', () => {
    const { html } = renderEmailHtml({ nodes: nodes as never, sanitize: (value) => value })
    expect(html).toContain(`font-family:${EMAIL_DEFAULT_FONT_STACK};font-size:28px`)
  })
})
