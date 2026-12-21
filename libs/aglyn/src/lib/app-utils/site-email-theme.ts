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

import type { HostTheme } from '@aglyn/shared-data-types'
import {
  buildEmailPalette,
  emailPaletteBaseForHost,
} from '@aglyn/shared-util-email/email-palette'
import type {
  EmailButtonText,
  EmailTheme,
} from '@aglyn/shared-util-email/email-render'

import { resolveSiteTheme, type ThemeHostDocument } from './site-theme'

/**
 * A site's theme as its email draws it (AGL-3370): the palette the published
 * site renders with (light scheme, since an inbox has one), its corner radius
 * and button type for buttons, and its body and heading fonts.
 *
 * One reading for the send and for the console's preview, so what the owner
 * previews is what the inbox gets: the send reads the host document with the
 * Admin SDK, the preview with the client SDK, and both hand it here.
 *
 * Resolved, not read off `theme`: a site's edits are an override on the theme
 * it picked (AGL-3404), so the stored theme alone is the design before
 * anything the site changed. A site with no theme of its own resolves the
 * same base the site itself does.
 *
 * Pure: no reads.
 */
export type SiteEmailThemeHost = ThemeHostDocument & {
  cname?: string | null
  subdomain?: string | null
}

export function siteEmailTheme(
  host: SiteEmailThemeHost | null | undefined,
): EmailTheme {
  const theme = resolveSiteTheme(host ?? null)
  const radius = theme?.shape?.borderRadius
  const fontFamily = themeFontStack(theme, theme?.typography?.fontFamily)
  const headingFontFamily = themeFontStack(theme, headingStack(theme))
  return {
    palette: buildEmailPalette({
      base: emailPaletteBaseForHost(host ?? null),
      colors: (theme?.colorSchemes?.light ?? null) as Record<string, unknown> | null,
    }),
    ...(typeof radius === 'number' ? { buttonRadius: radius } : {}),
    buttonText: siteButtonText(theme),
    ...(fontFamily ? { fontFamily } : {}),
    ...(headingFontFamily ? { headingFontFamily } : {}),
  }
}

/** The headings' own family: the first heading rung that names one. */
const HEADING_RUNGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const

function headingStack(theme: HostTheme | undefined): string | undefined {
  const variants = theme?.typography?.variants
  for (const rung of HEADING_RUNGS) {
    const family = variants?.[rung]?.fontFamily
    if (typeof family === 'string' && family.trim()) return family
  }
  return undefined
}

/**
 * A theme font stack with its kind made explicit: a stack that ends on no
 * generic family (`"Lora"`) takes the category the theme's font entry gives
 * that family, so the email's web-safe fallback is the same kind of face.
 */
function themeFontStack(
  theme: HostTheme | undefined,
  stack: unknown,
): string | undefined {
  if (typeof stack !== 'string' || !stack.trim()) return undefined
  const first = stack.split(',')[0]?.trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase()
  const entry = (theme?.fonts ?? []).find(
    (font) => typeof font?.family === 'string' && font.family.trim().toLowerCase() === first,
  )
  const generic = /(^|,)\s*(serif|sans-serif|monospace|cursive|fantasy|system-ui)\s*$/i.test(stack)
  const category =
    entry?.category === 'serif' || entry?.category === 'monospace'
      ? entry.category
      : entry?.category
        ? 'sans-serif'
        : undefined
  return !generic && category ? `${stack}, ${category}` : stack
}

/**
 * How the site's buttons set their label (AGL-3897): the theme's button type
 * (`typography.variants.button`, the variant the site's buttons are set in),
 * a `MuiButton` root override's case over it, and MUI's own button type —
 * uppercase, 500 — under both, which is what the site's buttons draw when
 * its theme says nothing.
 */
function siteButtonText(theme: HostTheme | null | undefined): EmailButtonText {
  type ButtonType = { textTransform?: unknown; fontWeight?: unknown; letterSpacing?: unknown }
  const read = theme as {
    typography?: { button?: ButtonType; variants?: { button?: ButtonType } }
    components?: { MuiButton?: { styleOverrides?: { root?: unknown } } }
  } | null
  const type = read?.typography?.variants?.button ?? read?.typography?.button ?? {}
  const root = read?.components?.MuiButton?.styleOverrides?.root
  const override = root && typeof root === 'object' ? (root as { textTransform?: unknown }).textTransform : undefined
  const transform = typeof override === 'string' ? override : typeof type.textTransform === 'string' ? type.textTransform : 'uppercase'
  const weight = Number(type.fontWeight)
  return {
    transform: transform as EmailButtonText['transform'],
    weight: Number.isFinite(weight) && weight >= 100 ? weight : 500,
    letterSpacing: typeof type.letterSpacing === 'string' ? type.letterSpacing : '0.02857em',
  }
}
