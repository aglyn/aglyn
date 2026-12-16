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

import Head from '@docusaurus/Head'
import { useLocation } from '@docusaurus/router'
import useDocusaurusContext from '@docusaurus/useDocusaurusContext'
import SiteMetadata from '@theme-original/SiteMetadata'
import type { ReactNode } from 'react'
import { cardUrl } from '../../share-card/share-card'

/**
 * Keep each page's own share card once the page's scripts have run.
 *
 * The build writes every page's card into its HTML (`src/share-card/`), but
 * the theme only knows the site-wide picture. A previewer that runs the page
 * before it reads the tags (iMessage does) therefore saw the theme put the
 * site-wide picture back, and every page shared as the home page again. This
 * names the page's card in the rendered head too, so both agree.
 *
 * It sits after the theme's defaults and before the page, so a page whose
 * front matter sets `image:` still wins.
 */
export default function SiteMetadataWithShareCard(): ReactNode {
  const { pathname } = useLocation()
  const { siteConfig } = useDocusaurusContext()
  const card = cardUrl(siteConfig.url, pathname)
  return (
    <>
      <SiteMetadata />
      <Head>
        <meta property="og:image" content={card} />
        <meta name="twitter:image" content={card} />
      </Head>
    </>
  )
}
