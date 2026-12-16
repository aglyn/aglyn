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
  createResponsiveTheme,
  hostThemeToThemeOptions,
  mergeThemeOptions,
  siteBaseOptions,
} from '@aglyn/shared-ui-theme'
import { type ReactNode, useMemo } from 'react'
import {
  buildColorTokenOptions,
  ColorPickerTokensContext,
} from './color-picker-tokens'

type HostTheme = Parameters<typeof hostThemeToThemeOptions>[0]

function sitePalette(
  theme: HostTheme | undefined,
  host: string | undefined,
  scheme: 'light' | 'dark',
): Record<string, unknown> {
  return createResponsiveTheme({
    themeOptions: mergeThemeOptions(
      siteBaseOptions(host, scheme),
      hostThemeToThemeOptions(theme, scheme),
    ),
  }).palette as unknown as Record<string, unknown>
}

/**
 * A SITE's theme colours as colour-picker swatches, outside the Besigner
 * (AGL-4292). The Besigner feeds its pickers from the canvas theme; a console
 * card that sets a colour the published site paints (the announcement bar)
 * has no canvas, so it builds the same two palettes from the site's theme
 * document, on the same base the published page layers it onto.
 *
 * @param theme - the site's resolved theme (`resolveSiteTheme(hostDoc)`).
 * @param host - the site's host name, for the base it wears; a customer
 *   site's base when absent.
 */
export function SiteColorTokensProvider(props: {
  theme: HostTheme | undefined
  host?: string
  children?: ReactNode
}) {
  const { theme, host, children } = props
  const options = useMemo(
    () =>
      buildColorTokenOptions(
        sitePalette(theme, host, 'light'),
        sitePalette(theme, host, 'dark'),
      ),
    [theme, host],
  )
  return (
    <ColorPickerTokensContext.Provider value={options}>
      {children}
    </ColorPickerTokensContext.Provider>
  )
}
SiteColorTokensProvider.displayName = 'SiteColorTokensProvider'

export default SiteColorTokensProvider
