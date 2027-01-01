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
'use client'

import { isHostInPreview, isScreenInPreview } from '@aglyn/aglyn/app-utils/site-preview'
import { openSitePreview } from '@aglyn/tenant-feature-instance/components/site-preview-switch'
import type { MouseEvent } from 'react'

/** What the choice of door reads off the host document. */
export interface LivePageHost {
  preview?: boolean
  maintenance?: unknown
  previewScreens?: Record<string, unknown>
}

/**
 * Does this page's live address show the public something other than the page?
 * The page is in preview, or the whole site is, or it is in maintenance.
 */
export function livePageIsTeamOnly(
  host: LivePageHost | null | undefined,
  screenId: string | null | undefined,
): boolean {
  return (
    isScreenInPreview(host as never, screenId) ||
    isHostInPreview(host) ||
    Boolean(host?.maintenance)
  )
}

/**
 * The click of a page's View / Open live page / Live control (AGL-4356).
 *
 * `undefined` for a page the public sees: the control's own `href` is the
 * whole answer. A team-only page opens through the console-minted enter link
 * instead, as Visit site does (AGL-4086), landing on the page itself. The
 * plain address answers the team with the site's 404 on a custom domain,
 * where no console cookie can reach. The `href` stays on the control, and is
 * where the tab goes when the link cannot be minted.
 */
export function teamOnlyLivePageClick(options: {
  user: Parameters<typeof openSitePreview>[0]
  hostId: string | null | undefined
  host: LivePageHost | null | undefined
  screenId: string | null | undefined
  liveUrl: string | null | undefined
}): ((event?: MouseEvent<any>) => void) | undefined {
  const { user, hostId, host, screenId, liveUrl } = options
  if (!hostId || !liveUrl || !livePageIsTeamOnly(host, screenId)) return undefined
  return (event) => {
    event?.preventDefault()
    void openSitePreview(user, hostId, liveUrl, new URL(liveUrl).pathname)
  }
}
