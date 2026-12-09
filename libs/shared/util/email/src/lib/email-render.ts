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
 * Email render pipeline (AGL-348): converts a designed email screen's
 * node map into email-client-compatible HTML (600px table layout,
 * inlined styles, bulletproof buttons) plus a plain-text alternative.
 * Pure — no I/O; callers resolve products/merge data first.
 *
 * Merge tokens ({{contact.firstName}}, {{unsubscribeUrl}}, …) substitute
 * from the provided map; unknown tokens are left in place so a missing
 * field is visible in test sends instead of silently blank.
 *
 * ## The safety contract, in one place
 *
 * Everything this emits is author-controlled, and it is emitted into mail
 * that has left the building. Three rules, all applied here rather than
 * left to a caller:
 *
 * 1. Block HTML goes through {@link EmailRenderOptions.sanitize}, which is
 *    REQUIRED. There is no identity default to fall back into.
 * 2. Every URL is scheme-checked against `@aglyn/shared-util-http` before it
 *    is escaped into an attribute — escaping stops an attribute breakout and
 *    says nothing at all about `javascript:`.
 * 3. Merge substitution into a URL cannot draw from the `contact.` namespace,
 *    so no template can route a recipient's own address into a query string.
 *
 * Mail clients strip most of this themselves, so none of the three is the
 * last line of defense in an inbox. They are the only line the moment one of
 * these documents renders outside one — a "view this email in your browser"
 * page is the ordinary way that happens.
 */

import {
  hasSafeLinkScheme,
  hasSafeMediaScheme,
} from '@aglyn/shared-util-http/safe-url-scheme'

import { linkifyEscapedText } from './email-linkify'
import {
  emailAccent,
  PLATFORM_EMAIL_PALETTE,
  resolveEmailColor,
  type EmailPalette,
} from './email-palette'
import { resolveEmailMediaSrc } from './email-media-src'
import { emailFontStack } from './email-fonts'

export interface EmailRenderProduct {
  name: string
  priceLabel?: string
  imageUrl?: string
  url?: string
}

export interface EmailRenderNode {
  componentId?: string
  props?: Record<string, any>
  nodes?: string[]
}

export interface EmailRenderOptions {
  /** Flat node map (screen version `nodes`). */
  nodes: Record<string, EmailRenderNode | undefined>
  /** Root node id (defaults to 'root'). */
  rootId?: string
  subject?: string
  /** Hidden preview line shown next to the subject in inboxes. */
  preheader?: string
  /** Merge values keyed by token body, e.g. 'contact.firstName'. */
  merge?: Record<string, string>
  /** Product data by id for emailProduct blocks. */
  products?: Record<string, EmailRenderProduct | undefined>
  /**
   * The HTML policy applied to every `emailRichtext` / `emailHtml` block.
   *
   * REQUIRED, and required is the point. A policy a caller may omit is a
   * policy that gets omitted, and an omitted one here is not a rendering
   * bug: the console renders these same nodes through `sanitizeCustomHtml`
   * before an author ever sees them, so an unpoliced mail render means two
   * renderers of one document disagreeing about safety, with the unsafe one
   * being the one that sends.
   *
   * This module cannot pick the policy for itself — it is `scope:shared` and
   * the sanitizer is aglyn-scoped, which nx forbids it to import — so the
   * choice belongs to the caller, and the type is what makes the caller make
   * it. Every send path passes `sanitizeAuthorHtml`, which is exactly what
   * `sanitizeCustomHtml` delegates to, so the mailed copy and the previewed
   * copy are the same function of the same string.
   */
  sanitize: (html: string) => string
  /**
   * Absolute origin serving this email's media, e.g. `https://acme.com`
   * (AGL-1224).
   *
   * An image an author picked with "Browse media" is stored as a
   * `media:{scope}/{mediaId}` reference, which resolves to the SITE-RELATIVE
   * CDN path `/api/media/cdn/…`. A browser has a page to resolve that
   * against; an inbox has nothing. Without this, every picked image is a
   * broken-image box in the delivered mail.
   *
   * It is an input rather than a lookup because this module is pure, and
   * because the CDN route is mounted in BOTH the console and the tenant app
   * — which origin is correct depends on whose email this is.
   */
  mediaOrigin?: string
  /**
   * Host doc id of the site sending, so an `org:`-scoped reference is
   * host-qualified. The CDN is unauthenticated and decides from the URL
   * alone, so an org asset restricted to particular sites is only served
   * through the qualified form.
   */
  mediaHostId?: string
  /**
   * Absolute URL of the sender's EMAIL logo, prepended as a centred row at
   * the top of the 600px table (AGL-2139).
   *
   * `emailLogoUrl` was a first-class field of `OrgBrandingProfile`, resolved,
   * collected in the branding editor, https-validated and persisted — and read
   * at ZERO render sites. An agency admin on the tier that costs the most
   * filled it in, the form saved, the value round-tripped, and it appeared in
   * no email ever. This is the consumer that makes it a live capability
   * rather than a stored string.
   *
   * Absent or blank emits NOTHING — not an empty row, not a spacer. An email
   * with a gap where a logo should be reads as broken; one without a logo
   * reads as plain, which is the correct appearance for an org that has not
   * set one.
   *
   * Ignored when {@link EmailRenderOptions.chrome} carries a header: that
   * header is the logo row, and a caller that has one passes the org's logo
   * through it, so a message never opens with two.
   */
  brandLogoUrl?: string
  /**
   * The sender's header and footer, drawn around the body (AGL-3322). See
   * {@link EmailChrome}. Absent draws neither.
   */
  chrome?: EmailChrome
  /**
   * The theme the email is sent under (AGL-3370): the console brand for the
   * platform's own mail, a white-label org's color over it, or the site's
   * theme for a site's mail. See {@link buildEmailPalette}.
   *
   * It does two things. A color an author picked in the Besigner is stored as
   * a palette token (`primary.main`), which a mail client cannot resolve, so
   * every color prop is resolved against this before it is written. And
   * what nobody picked (a button's fill and label, a link) takes the theme's
   * accent rather than a color of the renderer's own. Absent keeps the
   * renderer's neutral defaults and drops an unresolvable token.
   */
  palette?: EmailPalette
  /**
   * A button's corner radius in px: the theme's `shape.borderRadius`, which
   * the Besigner canvas draws the button with. Absent is MUI's default, 4.
   */
  buttonRadius?: number
  /**
   * How a button's label is set: the theme's own button type — its case,
   * weight and letter spacing — so a button reads like the buttons on the
   * console or the site it comes from (AGL-3897). Absent, mixed case at 600.
   */
  buttonText?: EmailButtonText
  /**
   * The theme's body font, as a CSS stack (`"Barlow", sans-serif`): the
   * site's `typography.fontFamily`. Written with the web-safe faces of the
   * same kind behind it ({@link emailFontStack}), since most inboxes load no
   * web font. Absent, Helvetica and Arial, as before.
   */
  fontFamily?: string
  /**
   * The theme's heading font, as a CSS stack: the family the site sets its
   * headings in. Headings, subheadings and eyebrows take it; absent, they
   * take {@link fontFamily}.
   */
  headingFontFamily?: string
}

/** A button label's type, from a theme's `typography.button`. */
export interface EmailButtonText {
  transform?: 'uppercase' | 'none' | 'capitalize' | 'lowercase'
  weight?: number
  letterSpacing?: string
}

/**
 * The row above the body that says who sent the mail.
 *
 * `logoAlt` is required because it does two jobs. It is the logo's `alt`,
 * which is what most inboxes show, since they block images by default. And
 * it is the header itself when there is no logo to draw — none was given, or
 * the one given cannot be fetched from an inbox — so the sender is named in
 * bold text rather than by a broken-image box.
 */
export interface EmailChromeHeader {
  /** The logo. Resolved and scheme-checked like every other image here. */
  logoUrl?: string
  /** The sender's name: the logo's alt text, or the header when no logo draws. */
  logoAlt: string
  /** Where the logo or name links. A refused scheme drops the link, not the header. */
  href?: string
}

/**
 * The rows under the body, in the order they draw. Each is optional, and a
 * footer with none of them draws nothing.
 */
export interface EmailChromeFooter {
  /** Why the recipient is getting this mail. */
  reason?: string
  /** Where to get help. Drawn as a link; dropped whole when the href is refused. */
  support?: { label: string; href: string }
  /** Who sent it, and from where: a copyright and postal line. */
  legal?: string
}

/**
 * A sender's header and footer, drawn by the renderer rather than placed by a
 * designer (AGL-3322).
 *
 * For mail whose body carries no header or footer of its own: a system
 * email's built-in copy, or a design sent under a brand whose own blocks it
 * may not carry. The caller decides WHICH brand; this only draws.
 *
 * Every string goes through the same merge substitution as the body, so
 * `{{org.name}}` in a footer line reads as the organization it names, and is
 * escaped like body text. Every URL goes through the same scheme checks as a
 * body link or image. The footer lines are appended to the plain-text part
 * too, the support link as its bare address, because a reader of that part is
 * owed the same reason and the same way to get help.
 */
export interface EmailChrome {
  header?: EmailChromeHeader
  footer?: EmailChromeFooter
}

/**
 * The theme an email is drawn in (AGL-3370): its palette, which resolves
 * every color an author picked and colors what they did not, its button
 * radius and label type, and its fonts. Spread into {@link EmailRenderOptions}.
 */
export type EmailTheme = Pick<
  EmailRenderOptions,
  'palette' | 'buttonRadius' | 'buttonText' | 'fontFamily' | 'headingFontFamily'
>

export interface RenderedEmail {
  html: string
  text: string
}


/**
 * The colours the chrome is drawn in (AGL-3322), named once.
 *
 * Literal because this is email HTML: mail clients strip `<style>` and read no
 * CSS variables, so no theme token reaches the wire. They are the values
 * already in the mail, not new ones — the ink and card of a default body
 * block, and the band and caption grey of the email footer block the
 * platform's own mail wears — so the chrome and the body it frames agree.
 */
const CHROME_PALETTE = {
  /** The sender's name in the header: body text's ink. */
  ink: '#1a1a1a',
  /** The header band: a default section's card. */
  card: '#ffffff',
  /** The footer band. */
  band: '#F8F9FA',
  /** Footer lines and the support link. */
  caption: '#757575',
} as const

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Substitutes {{token}} occurrences; unknown tokens stay visible. */
export function substituteMergeTokens(
  value: string,
  merge: Record<string, string> | undefined,
): string {
  return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, token: string) => {
    const replacement = merge?.[token]
    return replacement !== undefined ? replacement : match
  })
}

const TEXT_STYLES: Record<string, string> = {
  heading: `font-size:28px;font-weight:700;line-height:1.25`,
  subheading: `font-size:20px;font-weight:600;line-height:1.3`,
  body: `font-size:15px;font-weight:400;line-height:1.55`,
  caption: `font-size:12px;font-weight:400;line-height:1.5`,
  // A small label above a heading saying what the email is about: the site,
  // the workspace (AGL-3897).
  eyebrow: `font-size:12px;font-weight:700;line-height:1.4;letter-spacing:0.06em;text-transform:uppercase`,
  // The rows of a details panel; see `detailsHtml`.
  details: `font-size:14px;font-weight:400;line-height:1.45`,
  // A list of next steps or help, each a link; see `linksHtml`.
  links: `font-size:15px;font-weight:600;line-height:1.4`,
}

/** The space around each text style's row: a heading needs room below it, an eyebrow sits tight above one. */
const TEXT_PADDING: Record<string, string> = {
  heading: 'padding:4px 0 10px;',
  subheading: 'padding:14px 0 4px;',
  body: 'padding:5px 0;',
  caption: 'padding:5px 0;',
  eyebrow: 'padding:0 0 2px;',
  details: 'padding:10px 0;',
  links: 'padding:8px 0;',
}

/** A details value longer than this reads as a paragraph under its label rather than beside it. */
const DETAIL_INLINE_MAX = 48

/** The styles set in the theme's heading font. */
const HEADING_VARIANTS: ReadonlySet<string> = new Set(['heading', 'subheading', 'eyebrow'])

/** The styles whose words are secondary, drawn in the theme's muted text color unless a color is set. */
const MUTED_TEXT_STYLES: ReadonlySet<string> = new Set(['caption'])

/**
 * One line of a details panel split into its label and its value: at the
 * first ": " ("Device: Chrome on macOS"), else at the last " — " ("House
 * Blend × 2 — $24.00"). A line with neither is drawn across both columns.
 */
export function splitEmailDetailLine(line: string): { label: string; value: string } | null {
  const colon = line.indexOf(': ')
  if (colon > 0 && colon <= 48) return { label: line.slice(0, colon).trim(), value: line.slice(colon + 2).trim() }
  const dash = line.lastIndexOf(' — ')
  if (dash > 0) return { label: line.slice(0, dash).trim(), value: line.slice(dash + 3).trim() }
  return null
}

/** One full-width table row wrapping arbitrary cell HTML. */
const row = (cellHtml: string, cellStyle = ''): string =>
  `<tr><td style="${cellStyle}">${cellHtml}</td></tr>`

/**
 * The id the besigner roots every stored node map at — `CANVAS_ROOT_ELEMENT_ID`
 * in `@aglyn/aglyn`. `renderEmailHtml` still defaults `rootId` to `'root'` for
 * ad-hoc callers, but anything rendering a real besigner document MUST pass
 * this: rendering a besigner map as `'root'` finds no root and emits nothing
 * (AGL-765). Kept here so server code need not import the heavy `@aglyn/aglyn`
 * barrel; a drift guard in the console specs asserts the two stay equal.
 */
export const EMAIL_NODE_ROOT_ID = '_@_'

export function renderEmailHtml(options: EmailRenderOptions): RenderedEmail {
  const {
    nodes,
    rootId = 'root',
    subject = '',
    preheader = '',
    merge,
    products,
    sanitize,
    mediaOrigin,
    mediaHostId,
    brandLogoUrl,
    chrome,
    palette,
    buttonRadius,
    buttonText,
    fontFamily,
    headingFontFamily,
  } = options
  /** The site's body type over the web-safe faces; Helvetica and Arial with no theme. */
  const FONT = emailFontStack(fontFamily)
  /** The site's heading type, for headings, subheadings and eyebrows. */
  const HEADING_FONT = headingFontFamily ? emailFontStack(headingFontFamily) : FONT
  const radius =
    Number.isFinite(buttonRadius) && Number(buttonRadius) >= 0
      ? Math.min(Number(buttonRadius), 48)
      : 4
  const labelWeight =
    Number.isFinite(buttonText?.weight) && Number(buttonText?.weight) >= 100 ? Number(buttonText?.weight) : 600
  const labelCase =
    (buttonText?.transform && /^(uppercase|none|capitalize|lowercase)$/.test(buttonText.transform)
      ? `text-transform:${buttonText.transform};`
      : '') +
    (buttonText?.letterSpacing && /^-?[\d.]+(em|px|rem)$/.test(buttonText.letterSpacing)
      ? `letter-spacing:${buttonText.letterSpacing};`
      : '')

  /**
   * A stored color, resolved: a palette token against the theme, a literal
   * as written, anything else to the fallback. The only way a color prop
   * reaches the markup, so nothing unresolvable or unsafe is ever written
   * into a style attribute.
   */
  const colorOf = (value: unknown, fallback: string): string =>
    resolveEmailColor(value, palette) ?? fallback

  /** A theme token's color, from the email's palette, else the platform's, which resolves every one. */
  const themeColor = (token: string): string =>
    resolveEmailColor(token, palette) ?? resolveEmailColor(token, PLATFORM_EMAIL_PALETTE) ?? 'inherit'

  /**
   * A list of links (AGL-3897): each "Label — https://…" line a row whose
   * label is the link, in the theme's link color, with an arrow after it and
   * a hairline between rows — next steps, help pages. A line with no address
   * is drawn as plain text; an address the link check refuses drops the link
   * and keeps the words.
   */
  const linksHtml = (text: string, style: string): string => {
    const rule = themeColor('divider')
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
    const rows = lines.map((line, index) => {
      const split = splitEmailDetailLine(line)
      const href = split ? linkHref(split.value) : undefined
      const label = escapeEmailHtml(split ? split.label : line)
      const border = index > 0 ? `border-top:1px solid ${rule};` : ''
      const inner = href
        ? `<a href="${escapeEmailHtml(href)}" target="_blank" style="color:${accent.link};text-decoration:none;">${label}&nbsp;&rarr;</a>`
        : `<span style="color:${themeColor('text.primary')};">${label}</span>`
      return `<tr><td style="font-family:${FONT};${style};padding:10px 0;${border}">${inner}</td></tr>`
    })
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join('')}</table>`
  }

  /**
   * A details panel (AGL-3897): each line a row, its label muted on the left
   * and its value on the right, on a tinted ground with a hairline between
   * rows. A row whose label begins "Total" is the sum of the rows above it,
   * so it is drawn bold with a rule over it. A line that empties out — a
   * token the send left blank — draws no row.
   */
  const detailsHtml = (text: string, style: string, valueColor: string): string => {
    const muted = themeColor('text.secondary')
    const rule = themeColor('divider')
    // A line whose value a token left blank ("Location:") is not drawn.
    const lines = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.endsWith(':'))
    const cell = (value: string) => linkifyEscapedText(escapeEmailHtml(value), accent.link).replace(/\n/g, '<br />')
    // A line with no label of its own continues the value above it: a form
    // answer that ran over two lines is one row, not two.
    const entries: Array<{ label: string | null; value: string }> = []
    for (const line of lines) {
      const split = splitEmailDetailLine(line)
      const last = entries[entries.length - 1]
      if (!split && last?.label) last.value += `\n${line}`
      else entries.push(split ? { label: split.label, value: split.value } : { label: null, value: line })
    }
    const rows = entries.map((entry, index) => {
      const total = Boolean(entry.label && /^total\b/i.test(entry.label))
      const border = index > 0 ? `border-top:1px solid ${rule};` : ''
      const base = `font-family:${FONT};${style};padding:9px 0;vertical-align:top;${border}`
      if (!entry.label) {
        return `<tr><td colspan="2" style="${base}color:${valueColor};">${cell(entry.value)}</td></tr>`
      }
      // A long answer — a message, a note — reads as a paragraph under its
      // label, not as a bold run squeezed against the right edge.
      if (!total && (entry.value.length > DETAIL_INLINE_MAX || entry.value.includes('\n'))) {
        return (
          `<tr><td colspan="2" style="${base}">` +
          `<div style="color:${muted};padding-bottom:2px;">${cell(entry.label)}</div>` +
          `<div style="color:${valueColor};">${cell(entry.value)}</div>` +
          `</td></tr>`
        )
      }
      return (
        `<tr>` +
        `<td style="${base}color:${total ? valueColor : muted};${total ? 'font-weight:700;' : ''}padding-right:16px;">${cell(entry.label)}</td>` +
        `<td style="${base}color:${valueColor};font-weight:${total ? 700 : 600};text-align:right;word-break:break-word;">${cell(entry.value)}</td>` +
        `</tr>`
      )
    })
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ` +
      // On the theme's primary tint, the brand's own light ground.
      `style="background-color:${resolveEmailColor('tint.primary', palette) ?? themeColor('grey.50')};border-radius:8px;">` +
      `<tr><td style="padding:4px 16px;">` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join('')}</table>` +
      `</td></tr></table>`
    )
  }
  /**
   * The theme's accent, for what the author left unset: the fill, its label,
   * and the accent AS TEXT (`primary.dark`, where the fill itself may be too
   * pale to read as a link). The platform's stands in for a missing palette.
   */
  const accent = emailAccent(palette)

  const textParts: string[] = []
  const sub = (value: unknown): string =>
    substituteMergeTokens(String(value ?? ''), merge)

  /**
   * The merge map as it applies inside a URL: everything except the
   * `contact.` namespace.
   *
   * That namespace is the recipient — `contact.email`, `contact.name`,
   * `contact.firstName` are what campaign-send puts in the map. Substituting
   * them into an `href` or a `src` is how a template like
   * `https://example.test/?e={{contact.email}}` turns every send into the
   * recipient's own address on somebody's query string, and putting personal
   * data in a URL is a line this codebase does not cross. The refusal has to
   * live here because it is the SUBSTITUTION that creates the value: no
   * scheme check and no sanitizer can see the address, since the template
   * the author wrote and the editor reviewed contains only the token.
   *
   * Nothing else narrows: `{{unsubscribeUrl}}` and `{{site.url}}` ARE URLs
   * and are the reason a token appears in this position at all.
   *
   * A refused token is left standing rather than blanked, which is this
   * module's existing convention for a token it will not fill — a test send
   * shows `?e={{contact.email}}` in the link, which names the problem to the
   * author instead of silently shipping a subtly different URL.
   */
  const urlMerge = merge
    ? Object.fromEntries(
        Object.entries(merge).filter(
          ([token]) => !token.startsWith('contact.'),
        ),
      )
    : undefined

  /** {@link sub} for a value that lands in a URL — see {@link urlMerge}. */
  const subUrl = (value: unknown): string =>
    substituteMergeTokens(String(value ?? ''), urlMerge)

  /**
   * A link target safe to emit, or undefined.
   *
   * Escaping the value into the attribute stops a breakout and says nothing
   * about the scheme, so `escapeEmailHtml` on its own passes a stored
   * `javascript:` or `data:` href through verbatim. The check runs on the
   * SUBSTITUTED string, because a merge value is part of the final URL and a
   * template that reads clean can resolve to one that does not.
   */
  const linkHref = (value: unknown): string | undefined => {
    const href = subUrl(value)
    if (!href) return undefined
    return hasSafeLinkScheme(href) ? href : undefined
  }

  const origin = mediaOrigin?.replace(/\/+$/, '')

  /**
   * A stored image value turned into something an inbox can actually fetch,
   * or undefined (AGL-1224).
   *
   * `resolveEmailMediaSrc` handles the three stored generations — a `media:`
   * reference, the AGL-175 relative CDN path, and a plain absolute URL an
   * author typed — but the first two come back site-relative, which is the
   * whole bug: only a browser has a page to resolve them against.
   *
   * With no origin to absolutize against, the image is DROPPED rather than
   * emitted relative. Both are a missing picture; a dropped one leaves a gap,
   * while `src="/api/media/cdn/…"` renders as a broken-image box, which reads
   * to a recipient as a broken email rather than a plain one.
   *
   * ⚠️ This comment used to claim "neither send path relies on this — both
   * supply an origin", and treated reaching the drop as hypothetical. It was
   * wrong, and it was wrong in the direction that hides the bug: campaign-send
   * passed no `mediaOrigin`/`mediaHostId` at all, so every author-picked image
   * was silently dropped from every marketing campaign until AGL-1394. The
   * quiet failure IS still the right one for a caller that genuinely has no
   * origin — but "no caller reaches this" is a claim about the whole repo, and
   * it decays the moment someone adds a third send path. Verify it before
   * relying on it; do not restore a count here.
   *
   * A protocol-relative `//host/x.png` is passed through untouched: it is
   * already absolute enough to name a host, and prefixing an origin would
   * corrupt it.
   *
   * The scheme is checked on the way out. `resolveEmailMediaSrc` recognizes
   * the two stored reference forms and passes anything else through as an
   * author-typed URL, so it is this check and nothing else that stands
   * between what an author types and the `src` attribute. A refusal drops
   * the image on the same reasoning as everything else here that cannot be
   * made fetchable: a gap reads as a plain email, and a `src` we would not
   * stand behind is not made safer by shipping it.
   */
  const imageSrc = (value: unknown): string | undefined => {
    const resolved = resolveEmailMediaSrc(subUrl(value), mediaHostId)
    if (!resolved || !hasSafeMediaScheme(resolved)) return undefined
    if (!resolved.startsWith('/') || resolved.startsWith('//')) return resolved
    if (origin) return `${origin}${resolved}`
    // A Storage download URL resolves to the CDN path (AGL-3506). With no
    // origin to send it from, the absolute URL it already was still fetches,
    // which beats dropping the picture.
    const stored = subUrl(value)
    return stored && /^https:\/\//i.test(stored) ? stored : undefined
  }

  const renderChildren = (ids: string[] | undefined): string =>
    (ids ?? [])
      .map((id) => renderNode(id))
      .filter(Boolean)
      .join('')

  const renderNode = (id: string): string => {
    const node = nodes[id]
    if (!node) return ''
    const props = node.props ?? {}
    switch (node.componentId) {
      case 'emailSection': {
        const background = colorOf(props.backgroundColor, '#ffffff')
        const padding = Number.isFinite(Number(props.padding))
          ? Number(props.padding)
          : 24
        const align = props.align || 'left'
        // A ROW, like every other block, with the band's table inside its
        // cell. Whatever encloses a section is a table — the 600px column, or
        // another section's inner table — and a `<table>` placed straight into
        // a table's rows is not a child an HTML parser keeps there: it closes
        // the enclosing table and lands after it. Emitted bare, a section would
        // draw outside the column, as wide as the viewport rather than the
        // 600px the editor shows, and take every row after it out too.
        return row(
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ` +
            `style="background-color:${background};">` +
            row(
              `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
                renderChildren(node.nodes) +
                `</table>`,
              `padding:${padding}px;text-align:${align};`,
            ) +
            `</table>`,
        )
      }
      case 'emailText': {
        const merged = sub(props.children)
        // An eyebrow is a few parts joined by " · "; one a token left empty
        // ("{{host.businessName}} · Order #1042" on a site with no name) loses
        // its separator rather than starting with one.
        const text =
          props.variant === 'eyebrow'
            ? merged.replace(/^(\s*·\s*)+|(\s*·\s*)+$/g, '').replace(/(\s*·\s*){2,}/g, ' · ')
            : merged
        // A block whose copy is only a token the send left empty (a
        // notification with no detail line, AGL-3367) draws nothing, rather
        // than an empty row and a blank paragraph in the text part.
        if (!text.trim()) return ''
        // The text part of a details panel leaves out what the panel does: a
        // line whose value a token left blank ("Total:").
        textParts.push(
          props.variant === 'details'
            ? text.split('\n').filter((line) => !line.trim().endsWith(':')).join('\n')
            : text,
        )
        const variant = TEXT_STYLES[props.variant as string] ? (props.variant as string) : 'body'
        const style = TEXT_STYLES[variant]
        // Unpicked, secondary words take the theme's muted text, and an
        // eyebrow its brand color in the shade that reads as text.
        const color = props.color
          ? colorOf(props.color, '#1a1a1a')
          : variant === 'eyebrow'
            ? themeColor('primary.dark')
            : MUTED_TEXT_STYLES.has(variant)
              ? themeColor('text.secondary')
              : '#1a1a1a'
        const align = props.align || 'left'
        if (variant === 'links') {
          return row(linksHtml(text, style), TEXT_PADDING['links'])
        }
        if (variant === 'details') {
          return row(detailsHtml(text, style, props.color ? color : themeColor('text.primary')), TEXT_PADDING['details'])
        }
        return row(
          `<div style="font-family:${HEADING_VARIANTS.has(variant) ? HEADING_FONT : FONT};${style};color:${color};text-align:${align};">` +
            linkifyEscapedText(escapeEmailHtml(text), accent.link).replace(/\n/g, '<br />') +
            `</div>`,
          TEXT_PADDING[variant] ?? TEXT_PADDING['body'],
        )
      }
      case 'emailRichtext':
      case 'emailHtml': {
        const html = sanitize(sub(props.html))
        if (!html.trim()) return ''
        textParts.push(html.replace(/<[^>]+>/g, ' ').trim())
        return row(
          `<div style="font-family:${FONT};font-size:15px;line-height:1.55;">${html}</div>`,
          'padding:4px 0;',
        )
      }
      case 'emailImage': {
        const src = imageSrc(props.src)
        if (!src) return ''
        const width = Number(props.width) > 0 ? Number(props.width) : 600
        const alt = escapeEmailHtml(String(props.alt ?? ''))
        const align = props.align || 'center'
        const img =
          `<img src="${escapeEmailHtml(src)}" alt="${alt}" width="${Math.min(width, 600)}" ` +
          `style="display:inline-block;max-width:100%;height:auto;border:0;" />`
        // A refused href drops the WRAPPER, not the picture: the image is the
        // content and the link is decoration on it.
        const href = linkHref(props.href)
        return row(
          href
            ? `<a href="${escapeEmailHtml(href)}" target="_blank">${img}</a>`
            : img,
          `padding:8px 0;text-align:${align};`,
        )
      }
      case 'emailButton': {
        // A button written as merge tokens that the send left empty is one
        // this email has nothing to point at (an alert about no one item),
        // so it is left out rather than drawn going nowhere.
        const tokenOnly = (value: unknown): boolean =>
          /\{\{[^}]+\}\}/.test(String(value ?? '')) && !sub(value).trim()
        if (tokenOnly(props.href) || tokenOnly(props.children)) return ''
        const label = sub(props.children ?? 'Call to action')
        // A refused href falls back to the placeholder the empty case already
        // uses, so the button keeps its place in the layout and goes nowhere.
        // Dropping the row instead would take the author's copy with it, and
        // an inert button reads as an unfinished email rather than a broken
        // one. The plain-text alternative gets the same value the anchor
        // does — a text/plain body is inert, but it is still delivered mail
        // and a refused URL does not belong in it either.
        const href = linkHref(props.href ?? '#') ?? '#'
        const background = colorOf(props.backgroundColor, accent.fill)
        const color = colorOf(props.color, accent.label)
        const align = props.align || 'center'
        textParts.push(`${label}: ${href}`)
        // Bulletproof-ish button: padded anchor, table-aligned.
        return row(
          `<a href="${escapeEmailHtml(href)}" target="_blank" ` +
            `style="display:inline-block;padding:12px 28px;border-radius:${radius}px;` +
            `background-color:${background};color:${color};font-family:${FONT};` +
            `font-size:15px;font-weight:${labelWeight};text-decoration:none;${labelCase}">` +
            escapeEmailHtml(label) +
            `</a>`,
          `padding:12px 0;text-align:${align};`,
        )
      }
      case 'emailDivider': {
        const color = colorOf(props.color, '#e0e0e0')
        return row(
          `<div style="border-top:1px solid ${color};font-size:0;line-height:0;">&nbsp;</div>`,
          'padding:12px 0;',
        )
      }
      case 'emailSpacer': {
        const height = Number(props.height) > 0 ? Number(props.height) : 24
        return row(
          `<div style="height:${height}px;font-size:0;line-height:0;">&nbsp;</div>`,
        )
      }
      case 'emailProduct': {
        const product = props.productId
          ? products?.[String(props.productId)]
          : undefined
        if (!product) return ''
        const label = sub(props.buttonLabel ?? 'Shop now')
        // Catalog data rather than author markup, and the caller absolutizes
        // it before it arrives — but "it came from a trusted table" is a
        // claim about every writer of that table, so the same rule applies
        // here as to an author-typed href. Refused means no button and no
        // line in the text part; the product card itself still renders.
        const productUrl =
          product.url && hasSafeLinkScheme(product.url)
            ? product.url
            : undefined
        textParts.push(
          `${product.name}${product.priceLabel ? ` — ${product.priceLabel}` : ''}` +
            (productUrl ? `: ${productUrl}` : ''),
        )
        // Same treatment as emailImage: a catalog image can be a picked
        // asset, so it carries the same reference/relative forms (AGL-1224).
        const productImage = imageSrc(product.imageUrl)
        const image = productImage
          ? `<img src="${escapeEmailHtml(productImage)}" alt="${escapeEmailHtml(product.name)}" width="280" style="max-width:100%;height:auto;border:0;border-radius:6px;" /><br />`
          : ''
        const button = productUrl
          ? `<a href="${escapeEmailHtml(productUrl)}" target="_blank" style="display:inline-block;margin-top:8px;padding:10px 24px;border-radius:${radius}px;background-color:${accent.fill};color:${accent.label};font-family:${FONT};font-size:14px;font-weight:600;text-decoration:none;">${escapeEmailHtml(label)}</a>`
          : ''
        return row(
          `<div style="border:1px solid #e0e0e0;border-radius:8px;padding:16px;text-align:center;font-family:${FONT};">` +
            image +
            `<div style="font-size:16px;font-weight:600;margin-top:8px;">${escapeEmailHtml(product.name)}</div>` +
            (product.priceLabel
              ? `<div style="font-size:14px;color:#555555;margin-top:2px;">${escapeEmailHtml(product.priceLabel)}</div>`
              : '') +
            button +
            `</div>`,
          'padding:8px 0;',
        )
      }
      default: {
        // Unknown/web components: render their children so mixed documents
        // degrade gracefully instead of dropping content.
        return renderChildren(node.nodes)
      }
    }
  }

  const body = renderNode(rootId) || renderChildren(nodes[rootId]?.nodes)
  const preheaderHtml = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">` +
      escapeEmailHtml(sub(preheader)) +
      `</div>`
    : ''

  // INSIDE the 600px table, above the designed body, so it inherits the
  // column's width on a phone instead of being centred against the viewport.
  // `alt` is the product name where one is known, because a logo blocked by
  // the client (which is the default in most inboxes) must still say who sent
  // the mail. Height is capped rather than set, so a wordmark and a square
  // mark both land at a sane size without the sender supplying dimensions.
  //
  // The src goes through `imageSrc` like every other image in the message
  // (AGL-2230), and NOT into the tag raw. `emailLogoUrl` is collected by
  // `MediaUrlField`, whose "Browse" button writes the picked asset's
  // site-relative `cdnPath` — and the org DAM's other generation stores a
  // `media:{scope}/{mediaId}` reference. Neither is a URL an inbox can
  // resolve: there is no page to resolve it against, so a raw pass-through
  // put `src="media:h1/med9"` at the top of every transactional email a
  // white-label org sent. `imageSrc` absolutizes both forms against
  // `mediaOrigin`, passes a real https URL through untouched, and returns
  // undefined when it cannot produce something fetchable — in which case the
  // row is dropped, on the same reasoning as AGL-1224: a gap reads as a plain
  // email, a broken-image box reads as a broken one.
  const brandLogo = imageSrc(String(brandLogoUrl ?? '').trim()) ?? ''
  // The product name from the merge map, because most inboxes block images by
  // default — a logo with no `alt` is a blank box where the sender's identity
  // should be. Falls back to nothing rather than to a literal, which would
  // reintroduce the hard-coded brand this whole change removes.
  const brandLogoAlt = merge?.['brand.productName'] ?? ''
  const brandLogoHtml = brandLogo
    ? row(
        `<img src="${escapeEmailHtml(brandLogo)}" alt="${escapeEmailHtml(brandLogoAlt)}" ` +
          `style="max-height:48px;max-width:200px;display:block;margin:0 auto;border:0;" />`,
        'padding:24px 24px 0;text-align:center;',
      )
    : ''

  /**
   * The chrome header row, or '' when it has nothing to draw.
   *
   * Same placement and the same `imageSrc` as the logo row above, which it
   * replaces. Height is capped at 40px rather than set, so a wordmark and a
   * square mark both land at a sane size; the `height` attribute is for the
   * desktop clients that ignore CSS `max-height` and would otherwise draw the
   * file at its own size. A logo that cannot be fetched from an inbox falls
   * back to the name in bold, never to an `<img>` that draws a broken box.
   * White, so the header and a default body read as one card.
   */
  const renderChromeHeader = (header: EmailChromeHeader): string => {
    const logo = imageSrc(String(header.logoUrl ?? '').trim())
    const name = sub(header.logoAlt).trim()
    const href = linkHref(header.href)
    const link = (inner: string, style: string): string =>
      href
        ? `<a href="${escapeEmailHtml(href)}" target="_blank" style="${style}">${inner}</a>`
        : inner
    let mark: string
    if (logo) {
      mark = link(
        `<img src="${escapeEmailHtml(logo)}" alt="${escapeEmailHtml(name)}" height="40" ` +
          `style="display:block;margin:0 auto;border:0;height:auto;width:auto;max-height:40px;max-width:200px;" />`,
        'text-decoration:none;',
      )
    } else if (name) {
      mark =
        `<div style="font-family:${FONT};font-size:20px;font-weight:700;line-height:1.3;color:${CHROME_PALETTE.ink};text-align:center;">` +
        link(escapeEmailHtml(name), `color:${CHROME_PALETTE.ink};text-decoration:none;`) +
        `</div>`
    } else {
      return ''
    }
    return row(
      mark,
      `padding:24px 24px 0;text-align:center;background-color:${CHROME_PALETTE.card};`,
    )
  }

  const headerHtml = chrome?.header
    ? renderChromeHeader(chrome.header)
    : brandLogoHtml

  /**
   * The chrome footer: rows under the body in the look of the email footer
   * block the platform's own mail wears (a `#F8F9FA` section, padded 24,
   * centered captions), and the same lines appended to the plain-text part.
   *
   * Rendered AFTER the body on purpose: the body's blocks push their text as
   * they draw, and the footer's lines belong after all of it. A line that
   * resolves to nothing is left out rather than drawn as an empty row.
   */
  const renderChromeFooter = (footer: EmailChromeFooter): string => {
    const htmlLines: string[] = []
    const textLines: string[] = []
    const reason = sub(footer.reason).trim()
    if (reason) {
      htmlLines.push(escapeEmailHtml(reason))
      textLines.push(reason)
    }
    const supportLabel = sub(footer.support?.label).trim()
    const supportHref = linkHref(footer.support?.href)
    if (supportLabel && supportHref) {
      htmlLines.push(
        `<a href="${escapeEmailHtml(supportHref)}" target="_blank" ` +
          `style="color:${CHROME_PALETTE.caption};text-decoration:underline;">${escapeEmailHtml(supportLabel)}</a>`,
      )
      // A plain-text reader gets the address itself, bare: a mailto's
      // mailbox, or the URL. "Get help: https://…" names where it goes; a
      // label that already IS the mailbox is not repeated.
      const bare = /^mailto:/i.test(supportHref)
        ? supportHref.slice('mailto:'.length).split('?')[0]
        : supportHref
      textLines.push(supportLabel === bare ? bare : `${supportLabel}: ${bare}`)
    }
    const legal = sub(footer.legal).trim()
    if (legal) {
      htmlLines.push(escapeEmailHtml(legal))
      textLines.push(legal)
    }
    if (!htmlLines.length) return ''
    textParts.push(textLines.join('\n'))
    return row(
      htmlLines
        .map(
          (line, index) =>
            `<div style="font-family:${FONT};font-size:12px;font-weight:400;line-height:1.4;color:${CHROME_PALETTE.caption};` +
            `${index ? 'margin-top:8px;' : ''}">${line.replace(/\n/g, '<br />')}</div>`,
        )
        .join(''),
      `padding:24px;text-align:center;background-color:${CHROME_PALETTE.band};`,
    )
  }

  const footerHtml = chrome?.footer ? renderChromeFooter(chrome.footer) : ''

  const html =
    `<!DOCTYPE html><html><head><meta charset="utf-8" />` +
    `<meta name="viewport" content="width=device-width, initial-scale=1" />` +
    // Drawn for a light ground in the theme's colors: a client that offers
    // its own dark rendering (Apple Mail) is asked to show it as designed
    // rather than invert the brand's colors (AGL-3897).
    `<meta name="color-scheme" content="light only" />` +
    `<meta name="supported-color-schemes" content="light only" />` +
    `<style>:root{color-scheme:light only;supported-color-schemes:light only;}</style>` +
    `<title>${escapeEmailHtml(sub(subject))}</title></head>` +
    `<body style="margin:0;padding:0;background-color:#f4f4f4;">` +
    preheaderHtml +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;">` +
    row(
      `<table role="presentation" width="600" cellpadding="0" cellspacing="0" align="center" style="max-width:600px;width:100%;margin:0 auto;">` +
        headerHtml +
        body +
        footerHtml +
        `</table>`,
      'padding:24px 8px;',
    ) +
    `</table></body></html>`

  return { html, text: textParts.join('\n\n') }
}
