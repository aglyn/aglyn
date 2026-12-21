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

/*
 * What moving a site to another organization would do (AGL-3381), as the
 * staff console's confirmation reads it. Planned and performed by
 * `transferHost` in `@aglyn/tenant-data-admin/server/transfer-host`; the
 * shape lives here so the dialog can read it without reaching a server module.
 */

/** Why a transfer cannot go ahead, in words a staffer can act on. */
export interface HostTransferHold {
  code:
    | 'no-site'
    | 'no-destination'
    | 'same-organization'
    | 'consent-group'
    | 'site-limit'
    | 'sending-domain'
    | 'in-flight'
    /** A plugin's resource cannot move, e.g. its id is taken in the destination (AGL-4260). */
    | 'resource-conflict'
    /** A plugin could not say what moves with the site, so nothing may run on a guess. */
    | 'resource-unknown'
  message: string
}

/** Everything a transfer would do, and everything it would not. */
export interface HostTransferPlan {
  hostId: string
  siteName: string | null
  fromOrgId: string | null
  fromOrgName: string | null
  toOrgId: string
  toOrgName: string | null
  /** Refusals. The transfer runs only when this is empty. */
  holds: HostTransferHold[]
  /** What goes with the site, in plain words, for the dialog's "Moves with it" list (AGL-4260). */
  moves: string[]
  /** What is true after the transfer that a staffer should say out loud. */
  warnings: string[]
  facts: {
    /** Files in the site's own library (`hosts/{hostId}/media`): they move, ids and addresses intact. */
    siteMediaMoving: number
    /**
     * Files in the OLD organization's library that the site's pages name
     * (`media:org:{from}/…`). They stay there and keep rendering.
     */
    workspaceMediaUsed: Array<{ id: string; name: string }>
    /** What each plugin moves with the site and leaves behind (datasets, AGL-4260). */
    siteResources: Array<{
      pluginId: string
      noun: readonly [string, string]
      itemNoun: readonly [string, string]
      moving: Array<{ id: string; name: string; items: number | null }>
      staying: Array<{ id: string; name: string; sharedWith: 'sites' | 'all'; pages: string[] }>
    }>
    /** The site's import jobs, kept under the old organization as its history. */
    importJobsStaying: number
    /** The old organization's live API keys and app connections, which stop reaching the site. */
    connectionsStaying: number
    /** Media in the old organization's library scoped to this site. */
    mediaStaying: number
    /** Plugin documents the site owns that stay as the old organization's history. */
    ownedDocumentsStaying: Array<{ collection: string; count: number }>
    /** Old members whose only reach into the site was a per-site grant. */
    collaboratorsLosingAccess: number
    /** The dedicated sending domain that moves with the site, if any. */
    sendingDomain: string | null
    /** Plugins the site runs now that the destination does not enable. */
    pluginsLost: string[]
    /** The destination's sites against its limit. */
    siteLimit: { used: number; limit: number; allowed: boolean }
  }
}

