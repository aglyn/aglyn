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
 * ONE TEMPLATE'S PREVIEW, FOR A SURFACE THAT CANNOT RUN THE RENDERER (AGL-4305).
 *
 * The console's template page draws the email as an inbox receives it through
 * `EmailDesignPreview`, which runs the send path's own renderer in the
 * browser. The native apps cannot run that TypeScript, so this route runs the
 * SAME functions on the server and hands back the HTML: the version's nodes
 * decoded, the site's reusable blocks grafted (`composeReferencedComponents`),
 * the site's theme applied (`siteEmailTheme`) and `renderEmailHtml` — or
 * `renderTextEmailHtml` for a message with no design. It is not a second
 * renderer; {@link renderEmailPreview} is the component's branch, moved to
 * where both can reach it.
 *
 * The two differences from a real send are the console preview's, and the
 * native screen says them in the same words: merge tokens are left standing
 * (no merge map is passed), and product blocks are not resolved (they are
 * counted, so the screen can say how many are not drawn).
 *
 * ## Reads only, behind the gate the console page is behind
 *
 * The console opens a template when the reader is a member of the site (the
 * rules' `isHostMember`, which is what reading `hosts/{h}/screens/{s}` asks)
 * and holds "Manage data" (`data.manage`), the key the Emails console
 * extension declares. This route asks both, the key through
 * `memberHasPermissionOnHost` so a site collaborator is decided for the site
 * named. It writes nothing.
 */

import {
  registerPluginApiRoute,
  type PluginApiHandler,
} from '@aglyn/aglyn/server'
import {
  firebaseAdmin,
  getOrgForHost,
  memberHasPermissionOnHost,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
import {
  EMAIL_NODE_ROOT_ID,
  hostEmailOrigin,
  renderEmailHtml,
  renderTextEmailHtml,
  type EmailTheme,
} from '@aglyn/shared-util-email'
import { decodeStoredNodes } from '@aglyn/aglyn/app-utils/stored-nodes'
import { sanitizeAuthorHtml } from '@aglyn/aglyn/app-utils/author-html'
import {
  siteEmailTheme,
  type SiteEmailThemeHost,
} from '@aglyn/aglyn/app-utils/site-email-theme'
import {
  composeReferencedComponents,
  hostComponentReader,
} from '@aglyn/aglyn/app-utils/load-referenced-components'
import { permissionRefusalText } from '@aglyn/aglyn/app-utils/org-permissions'

/** The route, as `registerPluginApiRoute` names it (`GET /api/email/template-preview`). */
export const EMAIL_TEMPLATE_PREVIEW_ROUTE = 'email/template-preview'

/** The key the Emails console extension declares, and so the one this asks. */
export const EMAIL_TEMPLATE_PREVIEW_PERMISSION = 'data.manage'

/** What the route answers for a template. */
export interface EmailTemplatePreview {
  /** The email as an inbox receives it, or null when there is nothing to draw. */
  html: string | null
  /** The template's own subject line; empty when each email supplies one. */
  subject: string
  /** Product blocks in the design, which a preview does not resolve. */
  productBlocks: number
  /** A reusable block the design places could not be loaded, so is not drawn. */
  componentsFailed: boolean
}

/** Everything {@link renderEmailPreview} draws from. */
export interface EmailPreviewInput {
  /** The decoded node map, with the site's components already grafted. */
  nodes: Record<string, any>
  /** A plain-text body, for a message composed without a design. */
  text?: string
  subject?: string
  preheader?: string
  /** The site's palette, button shape and fonts, as `siteEmailTheme` reads them. */
  theme: EmailTheme
  /** The origin a site-relative image resolves against. */
  mediaOrigin?: string
  hostId: string
}

/**
 * `EmailDesignPreview`'s rendering branch, server-side: the send path's own
 * renderer over the same inputs, or null when there is nothing to draw.
 *
 * A map with no nodes renders the text body through the send path's text
 * synthesizer — what a message composed without a template mails — and a
 * design supersedes the text, exactly as it does at send time.
 */
export function renderEmailPreview(input: EmailPreviewInput): string | null {
  const { nodes, text, subject, preheader, theme, mediaOrigin, hostId } = input
  if (!Object.keys(nodes).length) {
    const body = String(text ?? '').trim()
    if (!body) return null
    return renderTextEmailHtml(body, subject, preheader) || null
  }
  const rendered = renderEmailHtml({
    // The same policy the send path applies, so what is previewed is what an
    // inbox receives; the native frame is a second wall, not this one.
    sanitize: sanitizeAuthorHtml,
    nodes,
    // Besigner maps are rooted at '_@_'. Rendering one as the default 'root'
    // finds no root and emits an empty 600px shell.
    rootId: EMAIL_NODE_ROOT_ID,
    subject,
    preheader,
    mediaOrigin,
    mediaHostId: hostId,
    ...theme,
  })
  return rendered.html || null
}

/** How many product blocks a node map places, which a preview leaves undrawn. */
export function countProductBlocks(nodes: Record<string, any>): number {
  return Object.values(nodes).filter(
    (node: any) => node?.componentId === 'emailProduct',
  ).length
}

function queryValue(value: string | string[] | undefined): string {
  return String((Array.isArray(value) ? value[0] : value) ?? '').trim()
}

/**
 * `GET email/template-preview?hostId=…&screenId=…` — one template drawn as the
 * console's template page draws it.
 */
export const emailTemplatePreviewHandler: PluginApiHandler = async (
  req,
  res,
) => {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const hostId = queryValue(req.query.hostId)
  const screenId = queryValue(req.query.screenId)
  if (!hostId || !screenId) {
    return res.status(400).json({ error: 'Missing hostId or screenId' })
  }
  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return res.status(401).json({ error: 'Unauthenticated' })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const hostSnapshot = await hostRef.get()
    if (!hostSnapshot.exists) {
      return res.status(404).json({ error: 'Unknown site' })
    }
    // The rules' `isHostMember`: any role on the site, what reading the
    // template's document asks.
    const memberRoles = (hostSnapshot.get('memberRoles') ?? {}) as Record<
      string,
      unknown
    >
    const refused = () =>
      res.status(403).json({
        error: permissionRefusalText(EMAIL_TEMPLATE_PREVIEW_PERMISSION),
        reason: 'permission',
        permission: EMAIL_TEMPLATE_PREVIEW_PERMISSION,
      })
    if (memberRoles[decoded.uid] == null) return refused()
    const orgId = String(
      (await getOrgForHost(hostId).catch(() => null))?.orgId ?? '',
    )
    const membership = orgId
      ? await resolveOrgMembership(decoded.uid, orgId).catch(() => null)
      : null
    if (
      !orgId ||
      !(await memberHasPermissionOnHost(
        orgId,
        hostId,
        membership?.member,
        EMAIL_TEMPLATE_PREVIEW_PERMISSION,
      ))
    ) {
      return refused()
    }

    const screenRef = hostRef.collection('screens').doc(screenId)
    const screenSnapshot = await screenRef.get()
    if (
      !screenSnapshot.exists ||
      screenSnapshot.get('kind') !== 'email' ||
      screenSnapshot.get('deletedAt') != null
    ) {
      return res.status(404).json({ error: 'Unknown template' })
    }
    const subject = String(screenSnapshot.get('emailSubject') ?? '')
    const preheader = String(screenSnapshot.get('emailPreheader') ?? '')
    const versionId = String(screenSnapshot.get('versionId') ?? '')
    const versionSnapshot = versionId
      ? await screenRef.collection('versions').doc(versionId).get()
      : null
    const stored =
      decodeStoredNodes<Record<string, any>>(
        versionSnapshot?.exists ? versionSnapshot.get('nodes') : null,
      ) ?? {}

    /*
     * The site's reusable blocks, grafted as the send grafts them. A failed
     * read draws the design without the blocks it could not load, and says
     * so, as the console preview does.
     */
    let nodes = stored
    let componentsFailed = false
    try {
      nodes = await composeReferencedComponents(
        stored,
        hostComponentReader(firestore as never, hostId),
      )
    } catch (error) {
      console.error('[email] template preview components failed', error)
      componentsFailed = true
    }

    const host = hostSnapshot.data() as
      | (SiteEmailThemeHost & { cname?: string; subdomain?: string })
      | undefined
    const html = renderEmailPreview({
      nodes,
      subject,
      preheader,
      theme: siteEmailTheme(host ?? null),
      // The site's own origin, as the send resolves a picked image: the
      // native frame loads with no base URL, so a relative src has nothing
      // to resolve against.
      mediaOrigin: hostEmailOrigin(host ?? null),
      hostId,
    })
    const answer: EmailTemplatePreview = {
      html,
      subject,
      productBlocks: countProductBlocks(nodes),
      componentsFailed,
    }
    return res.status(200).json(answer)
  } catch (error) {
    console.error('[email] template preview failed', error)
    return res
      .status(500)
      .json({ error: 'This email could not be drawn.' })
  }
}

/** Registered from `registerEmailConsoleApi`, beside the console's other reads. */
export function registerEmailTemplatePreviewApi(): void {
  registerPluginApiRoute(
    EMAIL_TEMPLATE_PREVIEW_ROUTE,
    emailTemplatePreviewHandler,
  )
}
