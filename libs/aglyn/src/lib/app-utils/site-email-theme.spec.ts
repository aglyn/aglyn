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
  PLATFORM_EMAIL_ACCENT,
  emailAccent,
} from '@aglyn/shared-util-email/email-palette'

import { siteEmailTheme } from './site-email-theme'

describe('siteEmailTheme', () => {
  it('reads the site’s edits over the theme it picked: colors and fonts', () => {
    const theme = siteEmailTheme({
      subdomain: 'acme',
      theme: {
        colorSchemes: { light: { primary: { main: '#0f62fe' } } },
        typography: {
          fontFamily: '"IBM Plex Sans", sans-serif',
          variants: { button: { textTransform: 'none', fontWeight: 400 } },
        },
        shape: { borderRadius: 0 },
      },
      themeOverride: {
        patch: {
          colorSchemes: { light: { primary: { main: '#0b5ed7' } } },
          typography: {
            fontFamily: '"Barlow", sans-serif',
            variants: { h2: { fontFamily: '"Barlow Condensed", sans-serif' } },
          },
        },
      },
    })
    expect(emailAccent(theme.palette).fill).toBe('#0b5ed7')
    expect(theme.fontFamily).toBe('"Barlow", sans-serif')
    expect(theme.headingFontFamily).toBe('"Barlow Condensed", sans-serif')
    expect(theme.buttonRadius).toBe(0)
    expect(theme.buttonText).toMatchObject({ transform: 'none', weight: 400 })
  })

  it('gives a stack with no generic family the kind its font entry names', () => {
    const theme = siteEmailTheme({
      theme: {
        typography: { fontFamily: '"Lora"' },
        fonts: [{ family: 'Lora', category: 'serif', source: 'google' }],
      },
    })
    expect(theme.fontFamily).toBe('"Lora", serif')
    expect(theme.headingFontFamily).toBeUndefined()
  })

  it('names no font and paints the neutral site base for a site with no theme', () => {
    const theme = siteEmailTheme({ subdomain: 'acme' })
    expect(theme.fontFamily).toBeUndefined()
    expect(emailAccent(theme.palette).fill).not.toBe(PLATFORM_EMAIL_ACCENT.fill)
  })
})
