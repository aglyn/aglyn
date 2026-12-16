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
 * The send seam. Every outbound application email in Aglyn goes through
 * here — invites, receipts, usage summaries, campaigns, staff alerts — and
 * everything that decides whether, as whom and to whom a message leaves is
 * decided here. The provider that then carries it is chosen by
 * `mail-providers.ts` and only carries it.
 *
 * Auth email (verification, password reset) is Firebase's job and does NOT
 * come through this module.
 */
import { isSampleEmailAddress } from './sample-recipients'
import {
  type EmailSendPriority,
  emailSendRateWindowStartMs,
  getEmailCredentialRefusalHandler,
  getEmailSendGovernor,
  isRefusablePriority,
  resolveSendPriority,
} from './send-rate'
import { renderTextEmailHtml } from './text-email-html'
import {
  sendingIdentityRefusal,
  pooledMarketingRefusal,
  type SendingIdentityAudience,
  type SendingIdentityVerdict,
} from './sending-domain'
import {
  appendUnsubscribeHtml,
  appendUnsubscribeText,
  getMarketingSendGate,
  isMarketingMessage,
  unsubscribeHeaders,
  type MarketingSendContext,
} from './marketing-send'
import {
  EMAIL_DELIVERABILITY_PREFLIGHT_TIMEOUT_MS,
  getEmailDeliverabilityPreflight,
  type EmailDeliverabilityPreflightVerdict,
  type EmailSendPurpose,
} from './email-deliverability'
import { bareSenderAddress } from './email-delivery-events'
import { screenTenantMessage } from './outbound-screen-gate'
import {
  askTransactionalSendCeiling,
  releaseTransactionalSendCeilingClaim,
  reportTransactionalSendCeilingRefusal,
  transactionalCeilingMonthResetMs,
  transactionalCeilingResetMs,
  transactionalCeilingSubject,
  type TransactionalSendCeilingClaim,
} from './transactional-send-ceiling'
import { providerRetryAtMs, type MailProviderSendResult } from './mail-provider'
import { mailProvider, mailProviderProblem } from './mail-providers'

/**
 * A delivery tag: attribution the provider hands back on every delivery
 * event for the message, which is how a bounce finds its sender (AGL-268).
 */
export interface EmailTag {
  name: string
  value: string
}

/**
 * A file carried with a message (AGL-4042): a signed waiver's PDF, say.
 * `content` is the file's bytes in base64. Bounded by
 * {@link EMAIL_ATTACHMENT_LIMITS}, and refused on a marketing send, which is
 * mail to a list and never a document owed to one person.
 */
export interface EmailAttachment {
  filename: string
  contentType: string
  content: string
}

export const EMAIL_ATTACHMENT_LIMITS = {
  count: 5,
  /** The base64 characters across every attachment of one message. */
  totalBase64Chars: 10 * 1024 * 1024,
} as const

/** The attachments a caller passed, or the reason they cannot ride. */
export function checkEmailAttachments(
  attachments: readonly EmailAttachment[] | undefined,
): { ok: true; attachments: EmailAttachment[] } | { ok: false; detail: string } {
  const list = (attachments ?? []).filter(Boolean)
  if (list.length > EMAIL_ATTACHMENT_LIMITS.count) {
    return { ok: false, detail: `A message carries at most ${EMAIL_ATTACHMENT_LIMITS.count} attachments.` }
  }
  let total = 0
  for (const attachment of list) {
    const filename = String(attachment.filename ?? '').trim()
    if (!filename || /[\\/\r\n]/.test(filename)) {
      return { ok: false, detail: 'An attachment needs a plain file name.' }
    }
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(String(attachment.contentType ?? ''))) {
      return { ok: false, detail: `The attachment ${filename} has no content type.` }
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(String(attachment.content ?? ''))) {
      return { ok: false, detail: `The attachment ${filename} is not base64.` }
    }
    total += attachment.content.length
  }
  if (total > EMAIL_ATTACHMENT_LIMITS.totalBase64Chars) {
    return { ok: false, detail: 'The attachments are too large to send.' }
  }
  return { ok: true, attachments: list.map((one) => ({ ...one, filename: one.filename.trim() })) }
}

export interface SendEmailOptions {
  /** One or more recipient addresses. */
  to: string | string[]
  subject: string
  /** Plain-text body. Supply at least one of `text` or `html`. */
  text?: string
  /**
   * HTML body. Supply at least one of `text` or `html`.
   *
   * Omitted, one is synthesized from `text` so the message always carries an
   * HTML part — a text-only message has no anchors, so its links are inert in
   * the inbox and the provider's click tracking has nothing to rewrite. See
   * `text-email-html.ts`.
   */
  html?: string
  /** Extra MIME headers, e.g. `List-Unsubscribe`. */
  headers?: Record<string, string>
  /** Delivery tags for the opens/clicks webhook. */
  tags?: EmailTag[]
  replyTo?: string | string[]
  /**
   * Blind copies (AGL-3699): addresses that receive the same message without
   * appearing on it — a review platform's invitation inbox copied on an order
   * email, for one. Never a second customer: a blind copy is not screened by
   * the deliverability preflight or the marketing gate, which ask about the
   * `to` recipients, so a marketing send refuses any.
   */
  bcc?: string | string[]
  /** Files carried with the message (AGL-4042); see {@link EmailAttachment}. */
  attachments?: EmailAttachment[]
  /*
   * THERE IS NO `from`.
   *
   * There was: a raw override of the configured sender, subordinate to a
   * resolved identity but winning over everything else, verified against
   * nothing. Every address this function can send from now comes from one of
   * exactly two places — the deployment's own `USAGE_EMAIL_FROM`, or a
   * {@link SendingIdentityVerdict} the server resolved from a document — and
   * neither is reachable from a request body.
   *
   * Deleting it rather than guarding it is what makes that a property instead
   * of a habit. A guard would have to be written correctly at each of the
   * ninety-odd call sites, or once here and then trusted; an option that does
   * not exist cannot be passed by the next sender, and `resolveSendingIdentity`
   * becomes the whole of the answer to "as whom does this leave".
   *
   * The resolution below reads no `from` from `options` either, so this is not
   * only a compile-time close. Marketplace plugin bundles reach `sendEmail` as
   * JavaScript and are typechecked against nothing.
   */
  /**
   * White-label display name for the sender (White-Label Phase 1). Replaces
   * only the display name in front of the verified address — the address
   * itself is never taken from the caller, so this cannot forge a different
   * sender. Callers pass `resolveBrandingProfile(org).fromName` here so an
   * agency's mail reads as their brand instead of "Aglyn".
   *
   * A SITE's mail leaves under the site's own name instead (AGL-3442): an
   * identity from `hostSendingIdentity` carries it, and it takes the place of
   * the org's branding default. A name of the caller's own, such as the
   * person writing a CRM email, still wins. See {@link messageFromName}.
   */
  fromName?: string
  /**
   * The server-resolved sending identity for this message, from
   * `resolveSendingIdentity`.
   *
   * Supplied, it decides the address and it may refuse the send outright —
   * `fromName` is subordinate to it, because a verdict is the answer to "may
   * this leave, and as whom" and a display name is not. Omitted, every
   * existing caller keeps the behavior it had: the configured platform
   * identity with an optional display name.
   *
   * Callers resolve it from the ORG DOCUMENT, never from request input. An
   * address assembled from a request body is a `From:` override wearing a new
   * name, and the invariant `applyFromName` exists to hold is that the
   * address cannot move off a verified identity.
   */
  sendingIdentity?: SendingIdentityVerdict | null
  /**
   * Whose mail this is — see {@link SendingIdentityAudience}.
   *
   * `tenant` says the message belongs to a SITE, and it makes the platform
   * sender unreachable: a tenant message with no resolved identity is refused
   * rather than sent from `aglyn.com`. Pair it with `sendingIdentity` from
   * `hostSendingIdentity(hostId)` and the ordinary path is unchanged; the flag
   * is what decides the behavior when that resolution is missing or refuses.
   *
   * Omitted, a send is platform mail and keeps the configured sender, because
   * that is what the console's own senders are. `email-audience-coverage.spec`
   * sweeps the tenant-owned trees so the omission cannot be an accident there.
   */
  audience?: SendingIdentityAudience
  /**
   * Delivers to an address whose account is BANNED (AGL-3420). A banned
   * account is sent nothing after its ban notice, by any sender; the lock
   * and lift notices themselves are the only mail that states this, and no
   * other sender may.
   */
  accountBanExempt?: boolean
  /**
   * Short label for logs, e.g. `'invite'` or `'usage-summary'`. Makes a
   * failure in the runtime logs traceable to the feature that caused it.
   *
   * Since AGL-2407 it is also stamped as a `context` TAG on every send —
   * see `contextTag` below.
   */
  context?: string
  /**
   * What the platform send-rate governor is allowed to do to this message
   * (AGL-2409). Omitted, it is derived from `context`: `'campaign'` is a
   * campaign and everything else is transactional, so no existing caller
   * changes and the default is the one that can never be refused.
   *
   * Set it to `'bulk'` ONLY from a resumable sweep — a cron that leaves its
   * subject unstamped and picks it up on the next run. A refusal for a bulk
   * send means "not this hour", and a caller that cannot come back would turn
   * that into a message nobody ever gets.
   */
  priority?: EmailSendPriority
  /**
   * Declares this message as MARKETING mail for one site's audience — see
   * `marketing-send.ts` for what that means and why it is one seam.
   *
   * Set it and the message gains, in one place, the three things marketing
   * mail owes: the RFC 8058 unsubscribe header pair plus a visible opt-out
   * link, a check against both suppression lists, and a ceiling on how much
   * one person receives from one site.
   *
   * ONE RECIPIENT. An unsubscribe link is an HMAC over the address it belongs
   * to, and a suppression verdict is about one person — so a marketing send
   * addressed to a list would carry the wrong link for everybody after the
   * first, and would ask the gate about one of them. Callers fan out.
   */
  marketing?: MarketingSendContext
  /**
   * What the RECIPIENT did that makes this message owed to them (AGL-3356):
   * `order` — a receipt, a gift card, a shipping notice for something they
   * bought; `booking` — a confirmation, reminder or change to something they
   * booked; `account` — a password reset or sign-in link they asked for.
   *
   * The outbound phishing screen's SOFT rules never hold an owed message; a
   * lookalike link still does, because a receipt that links to a brand's
   * disguise is the disguise. Omitted — the default, and the one a forgotten
   * caller gets — the message is treated as merchant-authored and every
   * tier applies. A MARKETING message is never owed, whatever it declares.
   */
  owedFor?: 'order' | 'booking' | 'account'
  /**
   * A review row that the caller's own screen held and staff RELEASED for
   * exactly this content — a campaign put back on the clock, an automation
   * step whose hold was dismissed. The send seam's screen honors it only
   * after confirming, through the installed gate, that it is a release for
   * this site; naming a row is not a way past the screen.
   */
  releasedReviewId?: string | null
}

/**
 * The `context` tag, attached to every send (AGL-2407).
 *
 * ## Why this is here and not at 37 call sites
 *
 * Until now `tags` were set by exactly one sender, `campaign-send.ts`, which
 * stamps `hostId` and `campaignId` for the opens/clicks webhook. Everything
 * else went out with NO tags at all, so a bounce on an invite, a password
 * reset, a receipt or a usage summary reached the webhook carrying nothing to
 * identify it, and was dropped.
 *
 * The obvious fix — thread an identifier through every call site — asks 37
 * places to remember, which is the shape that produces the 38th that does
 * not. But `context` is ALREADY threaded through 35 of the 37 for logging,
 * and it is exactly the right value: it names the sender. So the tag is
 * derived here, once, and no caller changes.
 *
 * Providers restrict tag values — to ASCII letters, digits, `_` and `-` at
 * the strictest — and one that rejects a value fails the whole send. Every `context` in
 * the tree is already a plain slug, but this is mail delivery — a value that
 * makes the send fail is far worse than a value that is sanitised — so the
 * label is normalised rather than trusted, and a context that sanitises to
 * nothing yields no tag rather than an invalid one.
 */
export function contextTag(context: string | undefined): EmailTag[] {
  const value = String(context ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return value ? [{ name: 'context', value }] : []
}

/**
 * Why a send did not happen. `unconfigured` and `no-recipient` mean nothing
 * was attempted; `rejected` and `network` mean the provider was asked and failed;
 * `rate-limited` is either, and says so in `status`.
 *
 * `rate-limited` (AGL-2409) and `frequency-capped` are the two a caller may
 * reasonably retry unchanged — see {@link isDeferrableSendResult}, which is
 * where that distinction is made once rather than at each sweep.
 */
export type SendEmailFailureReason =
  | 'unconfigured'
  | 'no-recipient'
  /**
   * The provider answered and would not take this message.
   *
   * Per-message and terminal: a malformed payload, an address the provider
   * will not accept, a tag it rejected. A caller that retries it unchanged
   * gets the same answer, so a batch settles the recipient rather than
   * holding a slot open for them.
   *
   * A 429 is deliberately NOT this. See `rate-limited`.
   */
  | 'rejected'
  | 'network'
  /**
   * A refusal that is about the RATE, not about this message — so the message
   * is intact and a later attempt sends it.
   *
   * Two sources, which is why it is one value. The platform hourly governor
   * refuses before the network and nothing is attempted (AGL-2409). The
   * provider asks for a slower pace when requests arrive faster than it
   * accepts them, and `status` is its answer (429 over HTTP) in that case.
   *
   * The provider arm reports here rather than as `rejected` because of what
   * the two mean to a batch. A `rejected` recipient is settled and never
   * addressed again, which is right for an address the provider will not take
   * and wrong for every recipient a 429 touches: nothing about them was
   * refused, the request was simply too soon. Classified as `rejected` a
   * single rate-limited burst silently deletes the rest of a campaign's
   * audience while the campaign reports itself complete — and the `sent`
   * figure stays honest throughout, so no rate on the report can show it.
   *
   * The provider's quota errors — `daily_quota_exceeded`,
   * `monthly_quota_exceeded` — are also 429 and also land here. That is the
   * right answer for the same reason: none of them is a statement about the
   * recipient, and all of them clear with time.
   */
  | 'rate-limited'
  /**
   * The org selected a custom sending domain and that domain is not verified.
   *
   * Distinct from `unconfigured` because the two need opposite responses: an
   * unconfigured deployment is the operator's to fix, while this is a
   * customer's DNS that is not finished, and the customer is the only person
   * who can finish it. `detail` carries the sentence naming the domain.
   *
   * This is the LAST line of defence, not the visible one. A caller that
   * reaches it has already skipped the check its route should have made, and
   * a refusal seen only here is a log line — which is the shape of the
   * `USAGE_EMAIL_FROM` outage. `performCampaignSend` refuses first, with a
   * `409`, so a person finds out.
   */
  | 'unverified-domain'
  /**
   * A MARKETING send whose recipient is on a suppression list — they
   * unsubscribed from this site, hard-bounced, or pressed "report spam".
   *
   * Terminal, and the only outcome here a caller must not retry: retrying is
   * the behavior the suppression exists to stop. Distinct from `rejected`
   * because nothing was attempted and nothing failed — this is the control
   * working.
   */
  | 'suppressed'
  /**
   * A MARKETING send refused because this person has already received their
   * ceiling from this site inside the window.
   *
   * Retryable, unlike `suppressed`: the window rolls. A resumable sweep does
   * not need to do anything about it — its next run asks again.
   */
  | 'frequency-capped'
  /**
   * A MARKETING send refused because this site has been mailing this person
   * for longer than the sunset window with nothing to show for it.
   *
   * TERMINAL for a sweep, and it sits with `suppressed` rather than with
   * `frequency-capped` for a reason worth stating: the frequency window
   * clears by the passage of time, so waiting works. A sunset clears when the
   * PERSON engages, which more mail from us cannot cause — so a sweep that
   * treated it as deferrable would re-read the same doomed row on every beat
   * forever. Nothing about the recipient has been reduced; the next message
   * after they open anything goes.
   */
  | 'unengaged'
  /**
   * The recipient's domain takes no mail — no MX and no address record, or
   * an RFC 7505 null MX — so the message would only have bounced
   * (AGL-3328). Refused for every purpose, transactional included, before
   * the provider was called; the address is suppressed with a reason of its
   * own. Terminal: the preflight answers the same until the domain's DNS
   * changes, which it re-reads daily.
   */
  | 'undeliverable'
  /**
   * A BULK or cold message whose recipient sits behind a mail gateway that
   * refused this sending domain twice in thirty days and delivered nothing
   * (AGL-3328). Terminal for this message rather than deferrable: the hold
   * lifts when the gateway delivers again or the refusals age out, which is
   * not something a sweep's next beat can wait out. Mail the recipient asked
   * for is never held.
   */
  | 'gateway-held'
  /**
   * The site or workspace this message belongs to is under a full lockdown
   * (AGL-3356), carried in on its sending identity. Terminal for this
   * message: a sweep that holds work across a suspension skips the host
   * before it gets here, so a caller that reaches this refusal is one with
   * no way to come back, and retrying would only ask the same question.
   */
  | 'suspended'
  /**
   * The outbound phishing screen held this message for staff review, or
   * staff already rejected a message carrying the same signals from this
   * site (AGL-3356). Nothing was attempted. Terminal for this message:
   * `detail` names the `HS-…` reference, and once staff release the review
   * the site's next message carrying the same signals sends.
   */
  | 'held-for-review'

export type SendEmailResult =
  | { sent: true; id: string | null }
  | {
      sent: false
      reason: SendEmailFailureReason
      /** HTTP status, when the provider answered over HTTP. */
      status?: number
      /** The provider's error text or the thrown message, trimmed for logs. */
      detail?: string
      /**
       * `rate-limited` only: the earliest instant a caller may try again —
       * when the platform hourly window rolls, or what the provider's own
       * `retry-after` asked for. A resumable sweep does not need to wait on
       * it; its next scheduled run is the retry.
       */
      retryAtMs?: number
    }

/**
 * The retry instant when the platform send-rate governor deferred this
 * message, or `null` for every other outcome (AGL-2409).
 *
 * A FUNCTION rather than `result.reason === 'rate-limited'` at each call site,
 * because `strictNullChecks` is OFF repo-wide and TypeScript will not narrow a
 * boolean-literal discriminant without it: `if (result.sent) … else
 * result.reason` does not compile, in every consumer, for a reason that has
 * nothing to do with this union. One helper is also one place to change if the
 * shape of a deferral ever moves.
 */
export function rateLimitedRetryAtMs(
  result: SendEmailResult | null | undefined,
): number | null {
  const failure = result as { reason?: string; retryAtMs?: number } | null
  if (!failure || failure.reason !== 'rate-limited') return null
  const retryAtMs = Number(failure.retryAtMs)
  return Number.isFinite(retryAtMs) ? retryAtMs : 0
}

/**
 * Why a send did not happen, or `null` when it did.
 *
 * The same accessor `rateLimitedRetryAtMs` is, generalized: `strictNullChecks`
 * is OFF repo-wide, so TypeScript will not narrow the union on `result.sent`
 * and reading `result.reason` at a call site does not compile.
 */
export function sendFailureReason(
  result: SendEmailResult | null | undefined,
): SendEmailFailureReason | null {
  const failure = result as {
    sent?: boolean
    reason?: SendEmailFailureReason
  } | null
  if (!failure || failure.sent) return null
  return failure.reason ?? null
}

/**
 * Whether this outcome is worth coming back for.
 *
 * TRUE only for the two refusals a later attempt can pass: the platform hour
 * rolls, and so does the marketing frequency window. Everything else is
 * either a delivery that happened or a failure a retry repeats — a
 * suppression most of all, since retrying is the exact behavior a suppression
 * exists to stop, and a sunset for the same reason at one remove: it clears
 * when the recipient engages, which no amount of further mail from us brings
 * about.
 *
 * A resumable sweep uses this to decide whether to leave its subject
 * unstamped. Stamping on a deferrable refusal discards a message; NOT
 * stamping on a terminal one re-reads the same doomed row on every beat until
 * it crowds out the work that could succeed. Both are silent, so the
 * distinction lives here instead of at each sweep.
 *
 * A FUNCTION rather than `result.reason === …` at each call site, because
 * `strictNullChecks` is OFF repo-wide and TypeScript will not narrow a
 * boolean-literal discriminant without it — the same reason
 * {@link rateLimitedRetryAtMs} beside it is one.
 */
export function isDeferrableSendResult(
  result: SendEmailResult | null | undefined,
): boolean {
  const reason = sendFailureReason(result)
  return reason === 'rate-limited' || reason === 'frequency-capped'
}

/**
 * Who a message is for, as the deliverability preflight reads it
 * (AGL-3328): `bulk` for anything a control may already refuse — marketing
 * by either of its two marks, a campaign, a resumable sweep — and
 * `transactional` for the rest, which a gateway hold never touches.
 *
 * Derived from what a sender already declares, for the reason
 * `isMarketingMessage` is: a label callers had to remember would be
 * forgotten by the one that matters, and the permissive answer is the one a
 * forgotten caller gets.
 */
export function emailSendPurpose(
  options: Pick<SendEmailOptions, 'priority' | 'context' | 'headers'> & { marketing?: unknown },
): EmailSendPurpose {
  if (isMarketingMessage(options)) return 'bulk'
  if (options.headers?.['List-Unsubscribe']) return 'bulk'
  return isRefusablePriority(resolveSendPriority(options.context, options.priority))
    ? 'bulk'
    : 'transactional'
}

/** The preflight's answer, or `null` when none is installed, it failed or it ran out of time. */
async function askDeliverabilityPreflight(
  request: Parameters<NonNullable<ReturnType<typeof getEmailDeliverabilityPreflight>>>[0],
  label: string,
): Promise<EmailDeliverabilityPreflightVerdict | null> {
  const preflight = getEmailDeliverabilityPreflight()
  if (!preflight) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      preflight(request),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`${label} deliverability preflight timed out — allowing`)
          resolve(null)
        }, EMAIL_DELIVERABILITY_PREFLIGHT_TIMEOUT_MS)
        ;(timer as { unref?: () => void })?.unref?.()
      }),
    ])
  } catch (error) {
    // Fails OPEN, the governor's posture: an outage on the control must not
    // become an outage on the mail.
    console.error(`${label} deliverability preflight failed — allowing`, error)
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * The display name a message leaves under (AGL-3442).
 *
 * A site's mail goes out under the site's own name — the business name its
 * emails render as `{{host.businessName}}`, else its display name, else the
 * org's branding default — which `hostSendingIdentity` resolves with the
 * address from the host and org documents it already reads. That is decided
 * here rather than at each sender because every site sender passes the org's
 * branding default as `fromName`, and to a visitor that is the platform's or
 * the agency's name rather than the business they dealt with. So the default
 * is replaced, and only the default: a name of the caller's own, such as the
 * person writing a CRM email, is still the name the message leaves under.
 *
 * Mail on any other identity — the platform's own, or a campaign's, which
 * resolves its identity without a host stamp and records the name its
 * composer chose — keeps the caller's `fromName` unchanged.
 */
export function messageFromName(
  options: Pick<SendEmailOptions, 'fromName' | 'sendingIdentity'>,
): string | undefined {
  const given = String(options.fromName ?? '').trim()
  const identity = options.sendingIdentity
  const siteName = String(identity?.fromName ?? '').trim()
  if (!siteName) return given || undefined
  const brandDefault = String(identity?.brandFromName ?? '').trim()
  return given && given !== brandDefault ? given : siteName
}

/**
 * The send seam's half of the outbound phishing screen (AGL-3356): every
 * message a SITE sends whose identity carries the workspace
 * `hostSendingIdentity` stamped, through {@link screenTenantMessage} — the
 * pure screen, its tiers, and the installed review store. `null` when the
 * message may go; fails open, as that function documents.
 */
export async function askOutboundScreen(
  options: SendEmailOptions,
  label = 'email',
): Promise<SendEmailResult | null> {
  const workspace = options.sendingIdentity?.workspace
  if (options.audience !== 'tenant' || !workspace?.hostId) return null
  const refusal = await screenTenantMessage(
    {
      workspace,
      subject: options.subject,
      // The name the message actually leaves under, so a site named after
      // somebody else's brand is screened on the `From:` line it would send.
      fromName: messageFromName(options) ?? null,
      // The resolved address, never anything the caller passed: the only
      // `From:` this message can leave on (AGL-3362).
      fromAddress: options.sendingIdentity?.from ?? null,
      replyTo: options.replyTo ?? null,
      bodies: [options.text, options.html],
      // A marketing message is never owed, whatever it declares.
      owed: Boolean(options.owedFor) && !isMarketingMessage(options),
      context: options.context ?? null,
      releasedReviewId: options.releasedReviewId ?? null,
    },
    label,
  )
  if (!refusal) return null
  console.warn(`${label} not sent — ${refusal.detail}`)
  return { sent: false, reason: 'held-for-review', detail: refusal.detail }
}

export interface EmailConfig {
  /** The id of the provider mail is handed to — see `mail-providers.ts`. */
  provider: string
  /** Settings that provider still needs before it can send; empty when it can. */
  missingSettings: string[]
  /** The platform's own sender, `USAGE_EMAIL_FROM`. */
  from: string | undefined
}

/**
 * Reads the email environment.
 *
 * Deliberately read per call rather than captured at module load: these run
 * in serverless handlers where the module may be evaluated during a build,
 * long before the runtime env exists.
 */
export function getEmailConfig(): EmailConfig {
  const provider = mailProvider()
  return {
    provider: provider.id,
    missingSettings: provider.missingSettings(),
    from: process.env.USAGE_EMAIL_FROM || undefined,
  }
}

/**
 * Where a reply to the platform's own mail goes: the operator's support
 * mailbox, `NEXT_PUBLIC_OPERATOR_SUPPORT_EMAIL`, or nothing when it is unset.
 */
export function platformReplyTo(): string | undefined {
  return (process.env.NEXT_PUBLIC_OPERATOR_SUPPORT_EMAIL || '').trim() || undefined
}

/**
 * True when the provider has its settings and `USAGE_EMAIL_FROM` is present.
 *
 * Callers that answer an HTTP request (rather than firing best-effort mail)
 * use this to return a 501 with an actionable message instead of pretending
 * to have sent something.
 */
export function isEmailConfigured(): boolean {
  const { missingSettings, from } = getEmailConfig()
  return !missingSettings.length && Boolean(from)
}

/**
 * Applies a white-label display name to a configured sender while keeping
 * its verified address (White-Label Phase 1). Accepts either a bare address
 * (`noreply@aglyn.com`) or an RFC-5322 `Name <addr>` header and returns
 * `"<fromName>" <addr>`. A blank name, or a value with no extractable
 * address, yields the original `from` untouched — the sender identity is
 * never dropped on the floor.
 */
export function applyFromName(
  from: string | undefined,
  fromName: string | undefined,
): string | undefined {
  const name = (fromName ?? '').trim()
  if (!from || !name) return from
  const angle = from.match(/<([^>]+)>/)
  const address = (angle ? angle[1] : from).trim()
  if (!address.includes('@')) return from
  // Quote the display name so commas/specials stay inside one mailbox.
  return `"${name.replace(/"/g, '')}" <${address}>`
}

function normalizeRecipients(to: string | string[]): string[] {
  const list = Array.isArray(to) ? to : [to]
  return list
    .map((address) => String(address ?? '').trim())
    .filter((address) => address.includes('@'))
}

/**
 * Sends one email through the deployment's mail provider.
 *
 * **Never throws and never rejects.** Outbound mail is best-effort across
 * every caller in this codebase — a checkout must not fail because a receipt
 * bounced — so every outcome comes back as a `SendEmailResult` instead. The
 * one thing callers must not do is ignore the result: `sent` is what tells
 * the user whether a message actually went out (AGL-708).
 *
 * When the env vars are missing this warns once per call and returns
 * `{ sent: false, reason: 'unconfigured' }` rather than failing, so local and
 * preview environments keep working without a mail provider.
 */
export async function sendEmail(
  options: SendEmailOptions,
): Promise<SendEmailResult> {
  const provider = mailProvider()
  const configuredFrom = process.env.USAGE_EMAIL_FROM || undefined
  const label = options.context ? `${options.context} email` : 'email'

  /*
   * THE SENDING-IDENTITY REFUSAL.
   *
   * Enforced here AND at the campaign route, independently, for the reason
   * the send-rate governor is enforced twice: the route's check is the one a
   * person sees, and this one is what holds when a caller does not make it.
   * A governor is injectable and a route is skippable, so neither may be the
   * only thing standing between an unverified domain and a send.
   *
   * Placed above the provider/`from` gate so a refusal cannot be reported as
   * `unconfigured` — the two have different owners and different fixes.
   */
  const identityRefusal = sendingIdentityRefusal(options.sendingIdentity)
  if (identityRefusal) {
    console.warn(`${label} refused — ${identityRefusal.message}`)
    return {
      sent: false,
      // A suspension is not a DNS state, and the merchant reading the
      // failure has nothing to finish — so it is named for what it is.
      reason:
        identityRefusal.code === 'workspace-suspended'
          ? 'suspended'
          : 'unverified-domain',
      detail: identityRefusal.message,
    }
  }

  // A resolved identity outranks the configured sender: it is the server's
  // answer to which verified address this message leaves on. Without one, the
  // white-label display name is applied to the configured verified sender
  // (White-Label Phase 1).
  //
  // Two sources, and `options` is neither of them. Nothing the caller passes
  // reaches the address — only the display name in front of it.
  const resolvedFrom = options.sendingIdentity?.from ?? null

  /*
   * THE PLATFORM DOMAIN IS NOT A FALLBACK FOR TENANT MAIL.
   *
   * `configuredFrom` is `USAGE_EMAIL_FROM` — an address on `aglyn.com`, where
   * Aglyn's own billing, account and console mail leaves from. A site's mail
   * reaching it means that site's list quality is charged against the domain
   * every other customer's password reset depends on.
   *
   * `resolveHostSendingIdentity` already refuses above, so a tenant caller
   * that resolved an identity never arrives here with `resolvedFrom` null.
   * This is the arm for a tenant caller that resolved NOTHING — the shape a
   * new send site takes when its author does not know an identity is owed —
   * and it is checked here rather than left to the call sites because ninety
   * of them cannot each be relied on to remember.
   */
  if (options.audience === 'tenant' && !resolvedFrom) {
    console.warn(
      `${label} refused — a site's mail cannot leave on the shared platform ` +
        'domain, and no sending identity was resolved for it',
    )
    return {
      sent: false,
      reason: 'unverified-domain',
      detail:
        'This message belongs to a site and no sending identity was ' +
        'resolved for it, so it was refused rather than sent from the ' +
        'shared Aglyn address.',
    }
  }

  const from = applyFromName(
    resolvedFrom ?? configuredFrom,
    messageFromName(options),
  )
  // Platform mail answers to the operator's support mailbox. The sending
  // subdomain has no inbox, so without this a reply to an account, billing
  // or team email went nowhere, and the From had to say "noreply" to admit
  // it. A message on a resolved identity (a site's own address) keeps
  // whatever its caller set; so does any caller that names its own.
  const replyTo =
    options.replyTo ??
    (resolvedFrom ? undefined : platformReplyTo())

  const missing = [
    ...provider.missingSettings(),
    ...(from ? [] : ['USAGE_EMAIL_FROM']),
  ]
  if (missing.length) {
    /*
     * An operator who chose a provider this process does not have is told
     * so as an ERROR: that is not a deployment without mail, it is mail
     * somebody set up going nowhere. See `mail-providers.ts`.
     */
    const problem = mailProviderProblem(provider)
    if (problem) {
      console.error(`${label} not sent — ${problem}`)
      return { sent: false, reason: 'unconfigured', detail: problem }
    }
    console.warn(`${label} skipped — set ${missing.join(' and ')} to deliver mail`)
    return { sent: false, reason: 'unconfigured' }
  }

  let to = normalizeRecipients(options.to)
  if (!to.length) {
    console.warn(`${label} skipped — no valid recipient address`)
    return { sent: false, reason: 'no-recipient' }
  }
  // A sample person's address (AGL-4285) is never mailed, whoever sent it:
  // dropped here, ahead of every gate that would spend or count anything.
  if (to.some(isSampleEmailAddress)) {
    to = to.filter((address) => !isSampleEmailAddress(address))
    if (!to.length) {
      console.warn(`${label} skipped — sample data has no real recipient`)
      return { sent: false, reason: 'no-recipient', detail: 'Sample data: nothing was sent.' }
    }
  }

  /*
   * THE OUTBOUND PHISHING SCREEN (AGL-3356).
   *
   * Asked for every message a SITE sends whose identity came through
   * `hostSendingIdentity` — which stamps the workspace on it — so one check
   * covers every tenant sender, first-party or marketplace, without any of
   * them calling it. See `outbound-screen-gate.ts`.
   *
   * Ahead of the preflight and every other gate: a message that must not
   * leave is decided before anything is spent on who receives it.
   */
  const screenRefusal = await askOutboundScreen(options, label)
  if (screenRefusal) return screenRefusal

  /*
   * THE DELIVERABILITY PREFLIGHT (AGL-3328).
   *
   * Asked before every other gate, because its refusal is the most final: a
   * recipient whose domain takes no mail is not a recipient this message or
   * any other can reach, and spending the marketing gate's reads or the
   * governor's hourly budget deciding more about them would be spending it
   * on a bounce. A recipient behind a gateway that refused this sending
   * domain twice is held — for bulk mail only; the purpose decides that,
   * and the preflight is told it.
   *
   * A multi-recipient message drops the refused and held recipients and goes
   * to the rest: one colleague's dead address must not stop the others'
   * notification.
   */
  const sendingAddress = bareSenderAddress(from)
  const preflight = await askDeliverabilityPreflight(
    {
      recipients: to.map((address) => address.toLowerCase()),
      purpose: emailSendPurpose(options),
      sendingDomain: sendingAddress ? sendingAddress.slice(sendingAddress.lastIndexOf('@') + 1) : null,
      sendingSource: options.sendingIdentity?.source ?? 'platform',
      context: options.context,
      hostId: options.marketing?.hostId ?? null,
      ...(options.accountBanExempt ? { accountBanExempt: true } : {}),
    },
    label,
  )
  if (preflight && (preflight.refused?.length || preflight.held?.length)) {
    const stopped = new Set(
      [...(preflight.refused ?? []), ...(preflight.held ?? [])].map((entry) =>
        String(entry?.email ?? '').toLowerCase(),
      ),
    )
    const remaining = to.filter((address) => !stopped.has(address.toLowerCase()))
    if (!remaining.length) {
      const refused = preflight.refused?.[0]
      const held = preflight.held?.[0]
      const detail = refused?.reason ?? held?.reason ?? 'The recipient cannot receive this message.'
      console.warn(`${label} not sent — ${detail}`)
      return { sent: false, reason: refused ? 'undeliverable' : 'gateway-held', detail }
    }
    console.warn(
      `${label} — ${to.length - remaining.length} of ${to.length} recipients ` +
        'dropped by the deliverability preflight',
    )
    to = remaining
  }

  /*
   * THE MARKETING GATE.
   *
   * Everything a marketing message owes, asked once, here — because the four
   * merchant-triggered bulk paths that owed it discharged none of it, and
   * asking four call sites to remember is the shape that produces the fifth
   * that does not.
   *
   * Ahead of the send-rate governor deliberately. A refusal here is a message
   * that must never leave, so spending platform hourly budget deciding that
   * would be budget the rest of the hour's mail no longer has.
   *
   * Nothing installed is UNGATED. Same posture as the governor: the durable
   * half lives in another library, and a deployment that never installs it
   * must still send.
   */
  /*
   * TWO URLS, and which one goes where is the whole RFC 8058 story.
   *
   * `unsubscribeUrl` is what a PERSON clicks in the footer below, and the
   * gate points it at the preference page so the stream this message belongs
   * to is one of the things they can stop instead of all of it.
   * `oneClickUrl` is what `List-Unsubscribe` names, and it must stay on the
   * route whose POST writes immediately — a mailbox provider POSTs it with
   * nobody present and reads the 200 as "done", which a page of checkboxes
   * cannot honor.
   *
   * It falls back to `unsubscribeUrl` for a caller that minted one link and
   * named no page, which is the only shape that was ever possible before the
   * gate minted the pair.
   */
  let unsubscribeUrl = options.marketing?.unsubscribeUrl ?? ''
  let oneClickUrl = options.marketing?.oneClickUrl ?? ''
  const attached = checkEmailAttachments(options.attachments)
  if (attached.ok === false) {
    console.error(`${label} refused — ${attached.detail}`)
    return { sent: false, reason: 'no-recipient', detail: attached.detail }
  }
  if (options.marketing) {
    if (attached.attachments.length) {
      console.error(`${label} refused — a marketing send carries no attachments`)
      return {
        sent: false,
        reason: 'no-recipient',
        detail: 'A marketing send carries no attachments.',
      }
    }
    if (normalizeRecipients(options.bcc ?? []).length) {
      // A blind copy of a marketing send is mail the gate never asked about.
      console.error(`${label} refused — a marketing send carries no blind copies`)
      return {
        sent: false,
        reason: 'no-recipient',
        detail: 'A marketing send carries no blind copies.',
      }
    }
    if (to.length !== 1) {
      // Not a delivery outcome — a caller error, and one that would put the
      // first recipient's signed unsubscribe link in everybody else's copy.
      console.error(
        `${label} refused — a marketing send addresses exactly one ` +
          `recipient, and this one names ${to.length}`,
      )
      return {
        sent: false,
        reason: 'no-recipient',
        detail: 'A marketing send addresses exactly one recipient.',
      }
    }
    const gate = getMarketingSendGate()
    if (gate) {
      let verdict: Awaited<ReturnType<typeof gate>> | null
      try {
        verdict = await gate({
          hostId: options.marketing.hostId,
          siteBase: options.marketing.siteBase,
          email: to[0],
          context: options.context,
          capped: options.marketing.capped !== false,
          // Passed through verbatim, INCLUDING absent. A default topic
          // applied here would invent a stream for every caller that named
          // none and let a topic opt-out refuse messages that belong to no
          // stream — see `MarketingSendContext.topicId`.
          ...(options.marketing.topicId
            ? { topicId: options.marketing.topicId }
            : {}),
          consentHostIds: options.marketing.consentHostIds,
          consentAwaitsConfirmation: options.marketing.consentAwaitsConfirmation,
        })
      } catch (error) {
        /*
         * FAILS OPEN, and the asymmetry with `filterSendableForHost` is
         * deliberate rather than an oversight. That helper fails CLOSED
         * because a suppression list it could not read is not a list that
         * said an address is safe to mail — and it keeps doing so, inside
         * the gate. What is being caught here is the gate itself being
         * unreachable or throwing, which is an outage on the control; an
         * outage on a control that becomes an outage on the product is the
         * worse of the two bugs, and it is the posture `sendEmail` takes
         * everywhere else.
         */
        console.error(`${label} marketing gate failed — allowing`, error)
        verdict = null
      }
      if (verdict && !verdict.allowed) {
        /*
         * A cadence refusal reports as `frequency-capped` rather than earning
         * a value of its own in {@link SendEmailFailureReason}.
         *
         * That union is what {@link isDeferrableSendResult} switches on, and
         * the two are deferrable for exactly the same reason: a later attempt
         * passes because time went by. A third value would have to be added
         * to that predicate as well, and a sweep built against the older
         * vocabulary would silently treat the recipient's own request as
         * terminal and stamp the subject — discarding a message the recipient
         * asked to receive later rather than never. Which of the two it was
         * is in `detail`, where a person reading a log needs it.
         */
        const reason: SendEmailFailureReason =
          verdict.refusal === 'frequency-capped' ||
          verdict.refusal === 'cadence-limited'
            ? 'frequency-capped'
            : verdict.refusal === 'unengaged'
              ? 'unengaged'
              : 'suppressed'
        console.warn(`${label} not sent — ${verdict.detail ?? reason}`)
        return { sent: false, reason, detail: verdict.detail }
      }
      unsubscribeUrl = unsubscribeUrl || verdict?.unsubscribeUrl || ''
      oneClickUrl = oneClickUrl || verdict?.oneClickUrl || ''
    }
    if (!unsubscribeUrl) {
      // A marketing message with no way out is the defect this gate exists to
      // close, so it is said out loud rather than shipped quietly. Not a
      // refusal: the cause is a missing `EMAIL_UNSUBSCRIBE_SECRET` or a host
      // with no public origin — an operator's configuration, not the
      // recipient's problem — and refusing here would turn it into silence.
      console.warn(
        `${label} carries no unsubscribe link — set ` +
          'EMAIL_UNSUBSCRIBE_SECRET and publish the site on a domain',
      )
    }
  }

  /*
   * BULK MAIL WITH NO WAY OUT DOES NOT LEAVE ON THE POOLED IDENTITY.
   *
   * The pool carries marketing for every site that has no domain of its own,
   * and what keeps that survivable is that a recipient can always stop it: the
   * complaint that would otherwise be charged to every other site on the member
   * has a cheaper alternative one click away. A message that lost its
   * unsubscribe link removes that alternative, so it is refused here rather
   * than sent at other people's expense.
   *
   * Asked AFTER the gate, because only here is the answer known. The URL may
   * arrive from the caller, from the gate that mints one per recipient, or —
   * for a campaign, which composes its own one-click pair upstream — as a
   * `List-Unsubscribe` header and no marketing context at all. Reading only one
   * of the three would refuse the senders that are behaving.
   *
   * The classification is DERIVED, never declared. See `isMarketingMessage`.
   */
  const pooledRefusal = isMarketingMessage(options)
    ? pooledMarketingRefusal(
        options.sendingIdentity,
        Boolean(unsubscribeUrl) ||
          Boolean(options.headers?.['List-Unsubscribe']),
      )
    : null
  if (pooledRefusal) {
    console.warn(`${label} refused — ${pooledRefusal.message}`)
    return {
      sent: false,
      reason: 'unverified-domain',
      detail: pooledRefusal.message,
    }
  }

  /*
   * THE PLATFORM SEND-RATE GOVERNOR (AGL-2409).
   *
   * Asked on EVERY send, including transactional ones, because the ceiling is
   * about total volume on one sending domain — a governor that only saw
   * campaigns would report a quiet hour while ten thousand receipts went out.
   * The governor counts what it grants.
   *
   * Two properties this block must have, in order:
   *
   *  1. **A refusal is honoured only for a refusable priority.** This is the
   *     second of the two enforcement points described in `send-rate.ts`.
   *     `emailSendRateVerdict` already cannot refuse a transactional send;
   *     the governor is INJECTABLE, so a wrong one is reachable, and the send
   *     path must still be unable to drop a password reset. Anything that is
   *     not explicitly a campaign or a bulk sweep sends regardless of the
   *     answer.
   *  2. **It fails open.** A governor that throws — Firestore unreachable, no
   *     Admin app, a bug — must not stop mail. The counter being unavailable
   *     is an outage on the control, and an outage on a control that turns
   *     into an outage on the product is a worse bug than the burst it was
   *     guarding. The same posture `sendEmail` takes everywhere else: it
   *     never throws, and neither does this.
   */
  // Blind copies, de-duplicated against the visible recipients: an address
  // on both would receive the message twice.
  const visible = new Set(to.map((address) => address.toLowerCase()))
  const bcc = [
    ...new Set(
      normalizeRecipients(options.bcc ?? []).filter(
        (address) => !visible.has(address.toLowerCase()) && !isSampleEmailAddress(address),
      ),
    ),
  ]

  const priority = resolveSendPriority(options.context, options.priority)

  /*
   * THE DAILY TRANSACTIONAL CEILING (AGL-4145).
   *
   * A site's non-campaign mail, counted per organization per UTC day and
   * refused past a ceiling no real store reaches. Asked AFTER every gate that
   * may refuse the message for its own reasons, so a message that was never
   * going to leave is not counted, and BEFORE the governor, so a workspace
   * that is past its ceiling cannot spend the platform's hourly budget on
   * messages this refuses. Security mail is decided exempt here, before the
   * gate is asked, so no installed gate can refuse a password reset.
   *
   * The claim is handed back on every path below where the message does not
   * leave. See `transactional-send-ceiling.ts`.
   */
  const ceiling = await claimTransactionalCeiling(
    options,
    priority,
    to.length + bcc.length,
    label,
  )
  if (ceiling.refusal) return ceiling.refusal
  const ceilingClaim = ceiling.claim

  const governor = getEmailSendGovernor()
  if (governor) {
    let verdict: Awaited<ReturnType<typeof governor>> | null
    try {
      verdict = await governor({
        priority,
        count: to.length + bcc.length,
        context: options.context,
      })
    } catch (error) {
      console.error(`${label} send-rate governor failed — allowing`, error)
      verdict = null
    }
    if (verdict && !verdict.allowed && isRefusablePriority(priority)) {
      const retryAtMs =
        verdict.retryAtMs ?? emailSendRateWindowStartMs(Date.now())
      console.warn(
        `${label} deferred — platform send rate reached ` +
          `(${verdict.used ?? '?'}/${verdict.ceiling ?? '?'} this hour)`,
      )
      await releaseTransactionalSendCeilingClaim(ceilingClaim, label)
      return {
        sent: false,
        reason: 'rate-limited',
        retryAtMs,
        detail:
          `Platform hourly send rate reached (${verdict.ceiling ?? '?'}/hour). ` +
          'Transactional mail is unaffected.',
      }
    }
  }

  /*
   * THE VISIBLE OPT-OUT, on both parts.
   *
   * The header pair below is for the mailbox provider; this is for the person
   * — CAN-SPAM asks for a mechanism the recipient can see and use, and most
   * clients render no control for the header at all. Both helpers are
   * idempotent by URL, so a sender that placed its own link (a designed
   * template rendering `{{unsubscribeUrl}}`, the campaign body's footer)
   * keeps its own placement and does not get a second one.
   *
   * `text` first and `html` from the result, so the synthesized HTML part
   * that stands in for a text-only message carries the link as an anchor
   * rather than as characters.
   */
  const text = unsubscribeUrl
    ? appendUnsubscribeText(options.text ?? '', unsubscribeUrl)
    : options.text
  const html = unsubscribeUrl
    ? options.html
      ? appendUnsubscribeHtml(options.html, unsubscribeUrl)
      : renderTextEmailHtml(text ?? '', options.subject)
    : options.html

  try {
    // The HTML part, from the caller when it has one and otherwise
    // synthesized from `text`. A message with no HTML part carries no
    // anchors, so its links are not links in the inbox AND the provider has
    // nothing to rewrite for click tracking — see `text-email-html.ts`. The
    // caller always wins: this can only fill a gap, never override a
    // designed template.
    const body = html || renderTextEmailHtml(text ?? '', options.subject)
    // The caller's headers plus the RFC 8058 pair for a marketing send.
    // Caller-first, so the campaign sender's own pair is the one that ships
    // and a merchant-authored header is never silently replaced.
    const headers = {
      ...unsubscribeHeaders(oneClickUrl || unsubscribeUrl),
      ...(options.headers ?? {}),
    }
    // The caller's tags plus the `context` tag (AGL-2407). Caller-first so a
    // sender that stamps its own `context` keeps it: a tag list with two
    // entries of one name is not a shape worth discovering in production,
    // and the explicit one is the more specific.
    const callerTags = options.tags ?? []
    const tags = [
      ...callerTags,
      ...(callerTags.some((tag) => tag?.name === 'context')
        ? []
        : contextTag(options.context)),
    ]

    const outcome = await provider.send(
      {
        from,
        to,
        subject: options.subject,
        ...(text ? { text } : {}),
        ...(body ? { html: body } : {}),
        ...(Object.keys(headers).length ? { headers } : {}),
        ...(tags.length ? { tags } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(bcc.length ? { bcc } : {}),
        ...(attached.attachments.length ? { attachments: attached.attachments } : {}),
      },
      options.context,
    )

    if (!outcome.accepted) {
      // `strictNullChecks` is off repo-wide, so the union does not narrow on
      // its boolean discriminant; the cast says what the branch already knows.
      const refusal = outcome as Extract<MailProviderSendResult, { accepted: false }>
      const detail = String(refusal.detail ?? '')
      // Nothing left, so nothing is counted against the organization's day.
      await releaseTransactionalSendCeilingClaim(ceilingClaim, label)
      /*
       * A REQUEST TO SLOW DOWN IS NOT A STATEMENT ABOUT THIS RECIPIENT, so it
       * does not report as one. See the `rate-limited` member of
       * {@link SendEmailFailureReason} for why the distinction is load-bearing
       * rather than cosmetic — every caller in the tree already has a branch
       * for a deferral, and none of them has one for "rejected, but try this
       * exact address again later".
       *
       * A warning rather than an error: the provider asking for a slower pace
       * is a normal thing to be told, and logging it at the level a failed
       * delivery uses is what teaches an operator to skim past both.
       */
      if (refusal.rateLimited) {
        const retryAtMs = refusal.retryAtMs ?? providerRetryAtMs(null)
        console.warn(
          `${label} deferred — the provider is rate limiting; retry in ` +
            `${Math.max(0, Math.round((retryAtMs - Date.now()) / 1000))}s`,
        )
        return {
          sent: false,
          reason: 'rate-limited',
          ...(refusal.status !== undefined ? { status: refusal.status } : {}),
          retryAtMs,
          detail: detail.slice(0, 500),
        }
      }
      console.error(`${label} failed`, refusal.status, detail)
      if (refusal.credentialRefused) {
        try {
          await getEmailCredentialRefusalHandler()?.()
        } catch (error) {
          console.error(`${label} credential refusal could not be reported`, error)
        }
      }
      return {
        sent: false,
        reason: 'rejected',
        ...(refusal.status !== undefined ? { status: refusal.status } : {}),
        detail: detail.slice(0, 500),
      }
    }

    return {
      sent: true,
      id: (outcome as Extract<MailProviderSendResult, { accepted: true }>).id ?? null,
    }
  } catch (error) {
    console.error(`${label} failed`, error)
    await releaseTransactionalSendCeilingClaim(ceilingClaim, label)
    return {
      sent: false,
      reason: 'network',
      detail: String((error as Error)?.message ?? error).slice(0, 500),
    }
  }
}

/**
 * The send seam's half of the daily transactional ceiling (AGL-4145): which
 * messages it governs is {@link transactionalCeilingSubject}'s decision, the
 * count is the installed gate's. A refusal comes back as `rate-limited` with
 * the next UTC midnight as `retryAtMs`, because the ceiling is a rate: the
 * message is intact and tomorrow it sends. Fails open, as the gate's ask
 * documents.
 */
async function claimTransactionalCeiling(
  options: SendEmailOptions,
  priority: EmailSendPriority,
  count: number,
  label: string,
): Promise<{
  refusal: SendEmailResult | null
  claim: TransactionalSendCeilingClaim | null
}> {
  const subject = transactionalCeilingSubject({
    audience: options.audience ?? null,
    workspace: options.sendingIdentity?.workspace ?? null,
    priority,
    context: options.context ?? null,
    // A marketing message is never owed, whatever it declares — the same
    // reading the phishing screen takes of `owedFor`.
    owedFor: isMarketingMessage(options) ? null : (options.owedFor ?? null),
    accountBanExempt: options.accountBanExempt ?? null,
  })
  if (!subject) return { refusal: null, claim: null }
  const nowMs = Date.now()
  const request = {
    orgId: subject.orgId,
    hostId: subject.hostId,
    count,
    ceiling: subject.ceiling,
    ...(Number.isFinite(subject.monthlyCeiling) ? { monthlyCeiling: subject.monthlyCeiling } : {}),
    context: options.context ?? null,
    nowMs,
  }
  const verdict = await askTransactionalSendCeiling(request, label)
  if (!verdict || verdict.allowed !== false) {
    return { refusal: null, claim: verdict?.claim ?? null }
  }
  // Recorded where staff see it before the refusal is returned: never a
  // silent drop. Outside the claim's time budget, so it cannot undo it.
  await reportTransactionalSendCeilingRefusal(request, verdict, label)
  if (verdict.period === 'month') {
    // The hard monthly cap (AGL-4227). Not a retry promise: the message is
    // refused, and only a resumable sender that defers to `retryAtMs` sends
    // it again, on the 1st (UTC).
    const cap = verdict.ceiling ?? subject.monthlyCeiling
    console.warn(
      `${label} not sent — the workspace ${subject.orgId} reached its monthly ` +
        `email limit (${verdict.used ?? '?'}/${cap} this month)`,
    )
    return {
      refusal: {
        sent: false,
        reason: 'rate-limited',
        retryAtMs: verdict.retryAtMs ?? transactionalCeilingMonthResetMs(nowMs),
        detail: `Monthly email limit reached (${cap} a month on this plan).`,
      },
      claim: null,
    }
  }
  const limit = verdict.ceiling ?? subject.ceiling
  console.warn(
    `${label} not sent — the workspace ${subject.orgId} reached its daily ` +
      `transactional ceiling (${verdict.used ?? '?'}/${limit} today)`,
  )
  return {
    refusal: {
      sent: false,
      reason: 'rate-limited',
      retryAtMs: verdict.retryAtMs ?? transactionalCeilingResetMs(nowMs),
      // States the limit only: whether it is sent later depends on the
      // sender, so this never promises a retry (AGL-4227).
      detail: `Daily transactional email ceiling reached (${limit}/day).`,
    },
    claim: null,
  }
}

export default sendEmail
