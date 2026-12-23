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

import * as Aglyn from '@aglyn/aglyn/server'
import type { SitePageEnricher } from '@aglyn/aglyn/server'
import { resolveSiteTimeZone } from '@aglyn/aglyn/app-utils/collection-entry-date'
import getVariables from '@aglyn/tenant-runtime/get-variables'
import * as MarketingModel from '../model'
import { OVERLAY_COPY_FIELDS, resolveOverlayCopy } from '../model/overlay-copy'
import { getClientAutomations, type ClientAutomation } from './get-client-automations'
import { getScreenExperiments, type ScreenExperiment } from './get-screen-experiments'
import getOverlays from './get-overlays'
import { CAMPAIGN_KIND } from '../model/campaign-kind'

/**
 * Marketing contributions to a rendered site page (AGL-418), relocated
 * verbatim from the tenant loader: overlays (announcement bar + popup with
 * server-resolved binding tokens, AGL-195/196/251), site-event automations
 * (AGL-256/257), and screen/section experiments (AGL-253). Every block is
 * entitlement-gated on the owning org's plan exactly as before; the shapes
 * written here are the wire contract the tenant page runtime consumes.
 */
export const marketingSitePageEnricher: SitePageEnricher = async ({
  hostId,
  host,
  org,
  path,
  screenId,
  screen,
  // Composed nodes (AGL-659), also read here for the interactions authored
  // on the elements themselves — see `getClientAutomations`.
  nodes,
  // No request path belongs to this surface (AGL-2511) — see the context
  // field. Everything below that reads `path` narrows to what is
  // path-independent instead of guessing an address.
  pathUnknown,
}) => {
  // Marketing overlays (AGL-195/196/247): marketingOverlays-gated on the
  // effective plan (plan-less = free = no overlays); binding tokens
  // resolve server-side so the client ships plain text.
  const overlaysEntitled = Aglyn.resolveOrgEntitlements(org).features
    .marketingOverlays
  const contentHash = (value: string) => {
    let hash = 0
    for (let index = 0; index < value.length; index += 1) {
      hash = (hash * 31 + value.charCodeAt(index)) | 0
    }
    return Math.abs(hash).toString(36)
  }
  // Marketing hub overlays (AGL-251): scheduled/targeted overlay docs
  // win over the legacy single announcementBar/popup host fields.
  const overlayPath = `/${path.replace(/^\/+/, '')}`.replace(/\/{2,}/g, '/')
  const allOverlayDocs = overlaysEntitled ? await getOverlays({ hostId }) : []
  // A path-targeted overlay cannot be resolved without a path, so on such a
  // surface only the ones that target every page remain — which is what an
  // overlay with no patterns already means. Filtered rather than skipped
  // wholesale: a site-wide announcement bar belongs on a designed 404 as much
  // as on any other page the site serves.
  const overlayDocs = pathUnknown
    ? allOverlayDocs.filter(
        (overlay) =>
          !overlay.pathPatterns?.some((pattern) => pattern.trim()) &&
          !overlay.excludePathPatterns?.some((pattern) => pattern.trim()),
      )
    : allOverlayDocs
  const activeOverlays = MarketingModel.resolveActiveOverlays(overlayDocs, {
    path: overlayPath,
  })
  const barConfig: Aglyn.HostAnnouncementBar | undefined = activeOverlays.bar
    ? { enabled: true, ...activeOverlays.bar.bar }
    : ((host as any)?.announcementBar as
        | Aglyn.HostAnnouncementBar
        | undefined)
  const popupConfig: Aglyn.HostPopup | undefined = activeOverlays.popup
    ? {
        enabled: true,
        ...activeOverlays.popup.popup,
        ...(activeOverlays.popup.startAtMs
          ? { startAtMs: activeOverlays.popup.startAtMs }
          : {}),
        ...(activeOverlays.popup.endAtMs
          ? { endAtMs: activeOverlays.popup.endAtMs }
          : {}),
      }
    : ((host as any)?.popup as Aglyn.HostPopup | undefined)
  /**
   * Overlay copy as the visitor reads it, through the one resolution every
   * overlay path shares.
   *
   * The site's variables are read at most once per page, and only for copy
   * that holds a token: most bars and popups are plain text and cost no read.
   */
  let overlayVariables:
    | Promise<Record<string, Aglyn.HostVariable>>
    | undefined
  // "The next event" in overlay copy and links (AGL-4292): the next upcoming
  // entry of the named collection, with this page held only until it ends.
  const timeZone = resolveSiteTimeZone(
    org as { timeZone?: string } | null,
    host as { timeZone?: string } | null,
  )
  const nextEventValues = async (value: unknown) =>
    Aglyn.nextEventTokenSlugs(value).size
      ? (await import('@aglyn/tenant-runtime/collection-event-window'))
          .readNextEventTokenValues({ hostId, value, timeZone })
      : {}
  const overlayCopy = async (text: string): Promise<string> => {
    if (!text.includes('{{')) return text
    const withEvents = Aglyn.resolveNextEventText(text, await nextEventValues(text))
    overlayVariables ??= getVariables({ hostId })
    return resolveOverlayCopy(withEvents, await overlayVariables, host)
  }
  const overlayLink = async (href: string | undefined): Promise<string> => {
    const link = String(href ?? '').trim()
    if (!link.includes('{{')) return link
    return Aglyn.resolveNextEventText(link, await nextEventValues(link)).trim()
  }
  /**
   * The bar's copy and link as this page shows them. A bar following an event
   * collection reads its next event: an empty link goes to the event's page,
   * and while nothing is coming up it says its fallback text, or is hidden
   * when it has none.
   */
  const barCopy = async (
    bar: Aglyn.HostAnnouncementBar,
  ): Promise<{ text: string; href: string } | null> => {
    const slug = String(bar.nextEventCollection ?? '').trim()
    if (!slug) {
      return bar.text
        ? { text: await overlayCopy(bar.text), href: await overlayLink(bar.href) }
        : null
    }
    const values = await nextEventValues(`{{next.${slug}.url}}`)
    const next = values[slug]
    if (!next) {
      const fallback = String(bar.noEventText ?? '').trim()
      return fallback
        ? { text: await overlayCopy(fallback), href: await overlayLink(bar.noEventHref) }
        : null
    }
    const text = bar.text
      ? await overlayCopy(bar.text)
      : [next.title, next.eventDates].filter(Boolean).join(' · ')
    return text ? { text, href: (await overlayLink(bar.href)) || next.url } : null
  }
  let announcementBar: Record<string, unknown> | null = null
  const shownBar =
    overlaysEntitled && barConfig?.enabled ? await barCopy(barConfig) : null
  if (shownBar) {
    const { text, href } = shownBar
    announcementBar = {
      text,
      ...(href ? { href } : {}),
      ...(barConfig.backgroundColor
        ? { backgroundColor: barConfig.backgroundColor }
        : {}),
      ...(barConfig.textColor ? { textColor: barConfig.textColor } : {}),
      dismissible: barConfig.dismissible !== false,
      contentHash: contentHash(text),
      ...(activeOverlays.bar?.$id
        ? { overlayId: activeOverlays.bar.$id }
        : {}),
    }
  }
  let popup: Record<string, unknown> | null = null
  if (overlaysEntitled && popupConfig?.enabled && popupConfig.body) {
    const body = await overlayCopy(popupConfig.body)
    const headline = popupConfig.headline
      ? await overlayCopy(popupConfig.headline)
      : undefined
    popup = {
      ...(headline ? { headline } : {}),
      body,
      ...(popupConfig.imageUrl ? { imageUrl: popupConfig.imageUrl } : {}),
      // Only alongside an image, and only when non-empty (AGL-1896) — same
      // bytes-on-every-request rule as `oncePerSession` below. An absent
      // `imageAlt` renders `alt=""`, which is what the popup always did.
      ...(popupConfig.imageUrl && popupConfig.imageAlt
        ? { imageAlt: popupConfig.imageAlt }
        : {}),
      ...(popupConfig.ctaLabel ? { ctaLabel: popupConfig.ctaLabel } : {}),
      ...(popupConfig.ctaHref
        ? { ctaHref: await overlayLink(popupConfig.ctaHref) }
        : {}),
      trigger: popupConfig.trigger ?? 'delay',
      triggerValue: Number(popupConfig.triggerValue ?? 3),
      frequencyDays: Math.max(1, Number(popupConfig.frequencyDays ?? 7)),
      // AGL-2174. Passed through only when set: the site contract is
      // serialised into every page, and an explicit `false` on every
      // popup that never asked for it is bytes on every request.
      ...(popupConfig.oncePerSession ? { oncePerSession: true } : {}),
      ...(popupConfig.collectEmail ? { collectEmail: true } : {}),
      ...(popupConfig.startAtMs ? { startAtMs: popupConfig.startAtMs } : {}),
      ...(popupConfig.endAtMs ? { endAtMs: popupConfig.endAtMs } : {}),
      contentHash: contentHash(`${headline ?? ''}|${body}`),
      ...(activeOverlays.popup?.$id
        ? { overlayId: activeOverlays.popup.$id }
        : {}),
    }
  }

  // Site-event automations (AGL-256/577): the engine loads on every plan
  // so basic presentational interactions (menu/drawer/show-hide/class/
  // nav/alert) work everywhere. Powerful steps are gated per-step inside
  // getClientAutomations — `actions` for server/overlay/analytics steps,
  // `webhooks` for runJs.
  const orgFeatures = Aglyn.resolveOrgEntitlements(org).features
  const clientAutomations: ClientAutomation[] = await getClientAutomations({
    hostId,
    path: overlayPath,
    actionsEntitled: !!orgFeatures.actions,
    allowJs: !!orgFeatures.webhooks,
    // The COMPOSED tree, so a layout's chrome and a reusable component's
    // internals contribute their own interactions under the graft ids the
    // renderer actually stamps.
    nodes: Aglyn.walkInteractionNodes(nodes),
    ...(pathUnknown ? { dropPathScoped: true } : {}),
  })
  // Screen/section experiments (AGL-253): Business-gated; composing a
  // tree per divergent variant is bounded (≤4) and ISR-cached.
  const experiments: ScreenExperiment[] =
    Aglyn.resolveOrgEntitlements(org).features.abTesting &&
    screenId &&
    screen
      ? await getScreenExperiments({
          hostId,
          screenId,
          screen,
          host: host as Aglyn.HostTokenSource,
        })
      : []

  /**
   * A stored bar or popup with its copy resolved and every other field as
   * stored. The site runtime renders these payloads as they arrive, so copy
   * left unresolved here reaches the visitor as the raw token.
   */
  const withOverlayCopy = async <T extends object>(payload: T): Promise<T> => {
    const resolved = { ...payload } as Record<string, unknown>
    for (const field of OVERLAY_COPY_FIELDS) {
      const value = resolved[field]
      if (typeof value === 'string') resolved[field] = await overlayCopy(value)
    }
    return resolved as T
  }

  /** A bar an automation shows, read as the page's own bar is (AGL-4292). */
  const automationBar = async (bar: Aglyn.HostAnnouncementBar) => {
    const shown = await barCopy(bar)
    return shown
      ? { bar: { ...bar, text: shown.text, ...(shown.href ? { href: shown.href } : {}) } }
      : {}
  }

  // Overlay payloads showOverlay steps reference (AGL-257).
  const automationOverlays: Record<string, any> = {}
  for (const automation of clientAutomations) {
    for (const step of automation.steps) {
      if (
        step.type === 'showOverlay' &&
        step.overlayId &&
        !automationOverlays[step.overlayId]
      ) {
        const overlay = allOverlayDocs.find(
          (candidate) => candidate.$id === step.overlayId,
        )
        if (overlay) {
          automationOverlays[step.overlayId] = {
            kind: overlay.kind,
            ...(overlay.bar ? await automationBar(overlay.bar) : {}),
            ...(overlay.popup
              ? { popup: await withOverlayCopy(overlay.popup) }
              : {}),
          }
        }
      }
    }
  }

  /*
   * THE CAMPAIGNS THIS PAGE IS FILED UNDER (AGL-3461), off the screen this
   * render already read — no read of its own. The runtime notes them as the
   * visitor's page touch and reports the visit to each campaign; the ids are
   * re-checked on the server at both ends, so a page cached before a refiling
   * can claim no campaign the screen no longer names.
   *
   * Absent for a page filed under nothing, so the ordinary page carries no
   * bytes for it.
   */
  const campaignIds =
    screenId && screen
      ? Aglyn.readContainerIds(screen as Record<string, unknown>, CAMPAIGN_KIND)
      : []

  return {
    ...(campaignIds.length
      ? { campaignPage: { screenId, campaignIds: campaignIds.slice(0, 5) } }
      : {}),
    announcementBar,
    popup,
    clientAutomations: JSON.parse(JSON.stringify(clientAutomations)),
    experiments: JSON.parse(JSON.stringify(experiments)),
    automationOverlays: Object.keys(automationOverlays).length
      ? JSON.parse(JSON.stringify(automationOverlays))
      : null,
  }
}
