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

import { decodeStoredNodes } from '@aglyn/aglyn'
import {
  EMAIL_NODE_ROOT_ID,
  renderEmailHtml,
  renderTextEmailHtml,
  type EmailTheme,
} from '@aglyn/shared-util-email'
import { sanitizeAuthorHtml } from '@aglyn/aglyn/app-utils/author-html'
import {
  siteEmailTheme,
  type SiteEmailThemeHost,
} from '@aglyn/aglyn/app-utils/site-email-theme'
import { collectReferencedComponentIds } from '@aglyn/aglyn/app-utils/compose-reusable-components'
import {
  composeReferencedComponents,
  type ReadComponentDocument,
  type StoredComponentDocument,
} from '@aglyn/aglyn/app-utils/load-referenced-components'
import { useFirestore } from '@aglyn/tenant-feature-instance'
import { Box, Stack, Typography } from '@mui/material'
import { doc, getDoc, type Firestore } from 'firebase/firestore'
import { useEffect, useMemo, useState } from 'react'

/**
 * One of the site's component documents through the CLIENT SDK, as the
 * on-demand loader reads it. `snapshot.data()` hands a compressed definition
 * back as a Firestore `Bytes`, which `readStoredComponentTree` decodes.
 */
function clientComponentReader(
  firestore: Firestore,
  hostId: string,
): ReadComponentDocument {
  return async (componentId) => {
    const snapshot = await getDoc(
      doc(firestore, 'hosts', hostId, 'components', componentId),
    )
    return snapshot.exists()
      ? (snapshot.data() as StoredComponentDocument)
      : null
  }
}

export interface EmailDesignPreviewProps {
  hostId: string
  /** The version document's raw `nodes` field, in any of its stored forms. */
  nodes: unknown
  /**
   * The plain-text body, for a message composed without a template.
   *
   * Such a message is not previewless — the send path synthesizes an HTML
   * part for it through `renderTextEmailHtml`, and that part is what the
   * inbox receives. Rendering the same function here shows the mailed copy
   * rather than reporting that there is nothing to show. Ignored when there
   * are nodes: a template supersedes it, exactly as it does at send time.
   */
  text?: string
  /** The version document has not arrived yet, as against not existing. */
  loading?: boolean
  subject?: string
  preheader?: string
  /** What to say when there is nothing to draw. */
  emptyMessage: string
  /**
   * An extra line under the frame — for a surface where the rendering has a
   * caveat of its own, such as a message sent before the template changed.
   */
  note?: string
}

/**
 * THE EMAIL AS AN INBOX RECEIVES IT, DRAWN SAFELY.
 *
 * ## The same renderer the send path calls
 *
 * `renderEmailHtml` is the function `campaign-send.ts` calls, given the same
 * `rootId` and the same stored node map — so what is drawn here is the
 * document that gets mailed, rather than a second rendering that agrees with
 * it until it does not. The besigner is NOT that: it draws canvas nodes as
 * React in a browser, which is a different pipeline with different output.
 *
 * Two inputs differ from a real send and both are said on screen. Merge
 * tokens are left standing — no merge map is passed, and the renderer leaves
 * unknown tokens visible for exactly this reason, so `{{contact.firstName}}`
 * shows where personalization lands instead of a blank. Product blocks
 * resolve against the catalog at send time and are not resolved here, because
 * doing so would put a catalog read on every preview for a picture that can
 * change between now and the send anyway.
 *
 * The site's theme is NOT one of them either. The send draws a site's mail
 * in the site's palette, button shape and fonts (AGL-3370), read off the
 * host document through `siteEmailTheme`; the preview reads the same
 * document and hands it to the same function, so an email previews in the
 * site's brand rather than the console's. Until that read answers, the frame
 * shows the loading line rather than a picture in the wrong colors; a failed
 * read draws the email unthemed, as the send does.
 *
 * The site's reusable blocks are NOT one of the differences (AGL-3287). A
 * shared header or footer placed in the design is grafted from the site's
 * published components before rendering, by the same composition the send
 * runs, so the preview shows the header the inbox will get. Only the
 * components the design places are read, in parallel, and a design that
 * places none costs no read.
 *
 * ## Sandboxed, because the HTML is tenant-authored
 *
 * The design is written by a site's own editors — or by a marketplace
 * publisher, on an installed template — and may contain a custom-HTML block.
 * It is rendered into an iframe with an EMPTY `sandbox` attribute, the
 * maximally restrictive form: no scripts, no forms, no popups, no top-level
 * navigation and, critically, no same-origin. The frame gets an opaque
 * origin, so nothing inside it can reach the console's cookies, storage or
 * DOM. `srcDoc` rather than a URL keeps the markup from ever being served
 * from the console's own origin, where the sandbox attribute would be the
 * only thing between tenant HTML and a live session.
 */
export function EmailDesignPreview(props: EmailDesignPreviewProps) {
  const {
    hostId,
    nodes: rawNodes,
    text,
    loading,
    subject,
    preheader,
    emptyMessage,
    note,
  } = props

  /*
   * The origin the preview's images are fetched from.
   *
   * A picked image is stored as a `media:` reference that resolves to the
   * site-RELATIVE CDN path, and the console mounts that route too — but a
   * sandboxed `srcDoc` frame has an opaque origin, so a relative `src` inside
   * it has nothing dependable to resolve against. Read after mount rather
   * than during render because a server render has no `window`, and a value
   * that differs between the two renders is a hydration mismatch on a string
   * the size of a whole email.
   */
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])

  const firestore = useFirestore()

  /*
   * THE SITE'S THEME, AS THE SEND READS IT. One host read per site shown,
   * tagged with the site it is for so a stale answer is never drawn.
   */
  const [siteTheme, setSiteTheme] = useState<{
    hostId: string
    theme: EmailTheme
  } | null>(null)
  const theme = siteTheme?.hostId === hostId ? siteTheme.theme : null
  useEffect(() => {
    if (theme) return
    let active = true
    Promise.resolve()
      .then(() => getDoc(doc(firestore, 'hosts', hostId)))
      .then((snapshot) => {
        if (!active) return
        const host = snapshot.exists()
          ? (snapshot.data() as SiteEmailThemeHost)
          : null
        setSiteTheme({ hostId, theme: siteEmailTheme(host) })
      })
      .catch((error) => {
        console.error(error)
        if (active) setSiteTheme({ hostId, theme: {} })
      })
    return () => {
      active = false
    }
  }, [firestore, hostId, theme])

  const stored = useMemo(
    () => decodeStoredNodes<Record<string, any>>(rawNodes) ?? {},
    [rawNodes],
  )
  /*
   * THE SITE'S REUSABLE BLOCKS, GRAFTED AS THE SEND GRAFTS THEM (AGL-3287).
   *
   * Tagged with the map it was composed FROM, so a stale answer — the design
   * changed while its components were being read — is never drawn as the
   * current one. Until the answer for this map arrives the frame shows the
   * loading line rather than the email with its header missing, which would be
   * a preview of a message nobody sends.
   *
   * A failed read draws the design without the blocks it could not load, and
   * says so: an empty space presented as the mail is the one thing a preview
   * must not do silently.
   */
  const placesComponents = useMemo(
    () => collectReferencedComponentIds(stored).size > 0,
    [stored],
  )
  const [composition, setComposition] = useState<{
    source: Record<string, any>
    hostId: string
    nodes: Record<string, any>
    failed: boolean
  } | null>(null)
  /** The composition of THIS map for THIS site, once there is one. */
  const composed =
    composition?.source === stored && composition.hostId === hostId
      ? composition
      : null
  useEffect(() => {
    // Composed already: a re-render asks for nothing more, so the reads are
    // one per design shown rather than one per render.
    if (!placesComponents || composed) return
    let active = true
    const settle = (nodes: Record<string, any>, failed: boolean) => {
      if (active) setComposition({ source: stored, hostId, nodes, failed })
    }
    composeReferencedComponents(
      stored,
      clientComponentReader(firestore, hostId),
    )
      .then((nodes) => settle(nodes, false))
      .catch((error) => {
        console.error(error)
        settle(stored, true)
      })
    return () => {
      active = false
    }
  }, [stored, placesComponents, composed, firestore, hostId])
  const composing = placesComponents && !composed
  /** What is drawn: the design with its blocks grafted; `null` while grafting. */
  const nodes: Record<string, any> | null = !placesComponents
    ? stored
    : (composed?.nodes ?? null)

  const productBlocks = useMemo(
    () =>
      Object.values(nodes ?? {}).filter(
        (node: any) => node?.componentId === 'emailProduct',
      ).length,
    [nodes],
  )
  const rendered = useMemo(() => {
    // Still reading the components this design places.
    if (!nodes) return null
    if (!Object.keys(nodes).length) {
      /*
       * A plain-text message renders through the send path's own text
       * synthesizer, so the frame below draws what was actually mailed.
       * `renderTextEmailHtml` escapes the body itself, which is why no
       * sanitizer is threaded here — there is no author markup to strip.
       */
      const body = String(text ?? '').trim()
      if (!body) return null
      const html = renderTextEmailHtml(body, subject, preheader)
      return html ? { html, text: body } : null
    }
    // Still reading the site's theme: no picture in the wrong colors.
    if (!theme) return null
    return renderEmailHtml({
      /*
       * The same policy the send path applies, so what is previewed here is
       * what an inbox receives. The sandboxed frame below is a second wall,
       * not this one's replacement — a preview that showed markup the mailed
       * copy strips would be a preview of a different email.
       */
      sanitize: sanitizeAuthorHtml,
      nodes,
      // Besigner maps are rooted at '_@_'. Rendering one as the default
      // 'root' finds no root and emits an empty 600px shell.
      rootId: EMAIL_NODE_ROOT_ID,
      subject,
      preheader,
      mediaOrigin: origin,
      mediaHostId: hostId,
      // The site's palette, button shape and fonts, as the send draws them.
      ...theme,
    })
  }, [nodes, theme, text, subject, preheader, origin, hostId])

  if (!rendered) {
    return (
      <Typography variant="body2" color="text.secondary">
        {loading || composing || (!theme && Object.keys(nodes ?? {}).length)
          ? 'Loading this email…'
          : emptyMessage}
      </Typography>
    )
  }

  return (
    <Stack spacing={1}>
      <Typography variant="body2">
        {subject
          ? `Subject: ${subject}`
          : 'This template carries no subject line of its own — each ' +
            'email supplies one.'}
      </Typography>
      <Box
        component="iframe"
        title="Email preview"
        /*
         * EMPTY sandbox — every restriction on, nothing allowed back. The
         * markup below is authored outside this console and may contain a
         * custom-HTML block, so it is rendered with no scripts, no forms, no
         * navigation and an opaque origin: it cannot reach the console's
         * session, storage or DOM even though it is drawn inside the console.
         */
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={rendered.html}
        sx={{
          width: '100%',
          // Fixed, with the frame's own scrollbar. A sandbox with no scripts
          // is a frame that cannot measure or report its content height, and
          // an iframe cannot size to its content on its own.
          height: 640,
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
          bgcolor: 'common.white',
        }}
      />
      <Typography variant="caption" color="text.secondary">
        {'Rendered by the same code that builds the mail. Merge tokens are ' +
          'left standing — a real send fills them from each recipient.'}
      </Typography>
      {productBlocks ? (
        <Typography variant="caption" color="text.secondary">
          {`${productBlocks} product ${
            productBlocks === 1 ? 'block is' : 'blocks are'
          } not drawn here — each resolves against the catalog when an email ` +
            'sends, so what it shows depends on the product at that moment.'}
        </Typography>
      ) : null}
      {composed?.failed ? (
        <Typography variant="caption" color="warning.main">
          {'A reusable block in this email could not be loaded, so it is ' +
            'not drawn here.'}
        </Typography>
      ) : null}
      {note ? (
        <Typography variant="caption" color="text.secondary">
          {note}
        </Typography>
      ) : null}
    </Stack>
  )
}
EmailDesignPreview.displayName = 'EmailDesignPreview'

export default EmailDesignPreview
