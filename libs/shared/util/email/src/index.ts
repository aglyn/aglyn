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

export * from './lib/send-email'
// Who carries the mail (AGL-3080): the provider contract, and the selection
// of the deployment's provider from the built-ins and any a plugin
// registered. The providers themselves are imported by their own paths —
// `@aglyn/shared-util-email/mail-provider-resend`, `…/mail-provider-webhook`
// — because nothing outside the seam should name one.
export * from './lib/mail-provider'
export * from './lib/mail-providers'
export * from './lib/send-rate'
export * from './lib/sender-reputation'
export * from './lib/send-ceilings'
export * from './lib/sending-domain'
export * from './lib/tracking-host'
export * from './lib/sending-mailbox'
export * from './lib/host-sender'
export * from './lib/platform-sending-domain'
export * from './lib/email-health'
export * from './lib/system-email-catalog'
export * from './lib/retention-emails'
export * from './lib/site-care-emails'
export * from './lib/site-care-project-emails'
export * from './lib/domain-emails'
export * from './lib/pos-hardware-emails'
export * from './lib/pos-cellular-emails'
export * from './lib/tap-to-pay-launch-emails'
export * from './lib/welcome-email'
export * from './lib/tenant-email-catalog'
export * from './lib/host-email-render'
export * from './lib/email-render'
export * from './lib/text-email-html'
export * from './lib/marketing-send'
// One conversation in the recipient's mailbox (AGL-4097): Message-ID,
// In-Reply-To and References for a record's later messages. Pure.
export * from './lib/email-thread'
// The List-Unsubscribe setting sequences and campaigns share (AGL-3307).
export * from './lib/list-unsubscribe'
export * from './lib/email-delivery-events'
// Received mail in the platform's vocabulary, which the CRM's capture route
// files from (AGL-2657); the provider reads it.
// Its neighbor `./lib/svix-signature` is deliberately NOT re-exported here:
// it holds a `crypto` HMAC, and this barrel is reached from the browser
// through `@aglyn/shared-ui-email-campaigns`, so a webhook imports it by its
// own path — `@aglyn/shared-util-email/svix-signature`.
export * from './lib/received-email'
export * from './lib/email-revenue-window'
// Exported so the console drift guard can pin it against @aglyn/aglyn.
export * from './lib/email-media-src'
// Same arrangement, same reason (AGL-1223): a copy of `decodeStoredNodes`
// this scope:shared lib may not import, pinned by `email-nodes-drift.spec.ts`.
export * from './lib/stored-email-nodes'
export * from './lib/email-merge'
// The deliverability engine every send path asks (AGL-3328): the gateway an
// MX names and its ledger, the bounce reader, and the address verdicts. Pure
// — the DNS lookup and the store are injected by `@aglyn/tenant-data-admin`,
// so nothing here reaches `node:dns` from the browser.
export * from './lib/mail-gateway'
export * from './lib/mail-bounce'
export * from './lib/email-deliverability'
// The sender's side of the same engine (AGL-3328): SPF, DKIM and DMARC for
// the domain mail leaves from, and whether they align. Pure as well; the
// lookups are `@aglyn/tenant-data-admin`'s.
export * from './lib/sender-readiness'
// The outbound phishing screen a young workspace's campaigns and automated
// email pass (AGL-3356). Pure; the hold it leads to is `tenant-data-admin`'s.
export * from './lib/outbound-phishing-screen'
// The send seam's gate for that screen — the store a hold writes is injected
// by `@aglyn/tenant-data-admin`, like the governor's.
export * from './lib/outbound-screen-gate'
// The per-organization daily ceiling on a site's non-campaign mail
// (AGL-4145). Pure; the counter it claims against is `tenant-data-admin`'s.
export * from './lib/transactional-send-ceiling'
// The same screen read over a published page (AGL-3356): lookalike links and
// embeds, author-defined credential fields, a brand's call to action.
export * from './lib/hosted-page-screen'
// The reputation lookup every foreign link a page, an email or a redirect
// points at passes (AGL-3451). Pure; the lookup is injected by
// `@aglyn/tenant-data-admin`, which holds the credential and the cache.
export * from './lib/link-reputation'
// The site's theme palette as plain data (AGL-3370), so a palette token an
// author picked resolves in mail. Built without MUI; `shared-ui-theme`'s
// parity spec holds it equal to the theme.
export * from './lib/email-palette'
export * from './lib/email-fonts'
export * from './lib/email-design-chrome'
export * from './lib/sample-recipients'
