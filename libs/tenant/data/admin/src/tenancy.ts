/**
 * @license
 * Copyright 2022 Aglyn LLC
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

export * from './lib/server/analytics-retention'
export * from './lib/server/api-http'
export * from './lib/server/api-keys'
// Connector sign-in (AGL-4225): the OAuth door the MCP endpoint is reached
// through, beside the keys it resolves to the same `/api/v1` context as.
export * from './lib/server/connector-oauth'
export * from './lib/server/connector-oauth-store'
export * from './lib/server/woo-connect'
export * from './lib/server/woo-connect-store'
export * from './lib/server/woo-connect-consent'
export * from './lib/server/account-emails'
export * from './lib/server/auth-pools'
export * from './lib/server/bandwidth-cap-engage'
export * from './lib/server/client-error-report'
// The merchant's payment account, as a contract. Its adapter is not exported:
// a plugin asks the contract, and the doors that only need the readiness rule
// import `@aglyn/tenant-data-admin/server/payment-provider` directly, which
// loads no Firebase.
export {
  accountChargeModel,
  connectedAccountHeader,
  DIRECT_CHARGE_ACCOUNT_PARAMS,
  directChargeParams,
  merchantAccountInOtherMode,
  merchantAccountIsReady,
  merchantAccountReadiness,
  merchantAccountReplacement,
  paymentProvider,
  PREVIOUS_MERCHANT_ACCOUNTS_FIELD,
  saleChargeModel,
} from './lib/server/payment-provider'
export type {
  SaleChargeModel,
  MerchantAccountReadiness,
  MerchantAccountReadinessInput,
  PaymentMode,
  PaymentProvider,
  PaymentProviderEvent,
} from './lib/server/payment-provider'
export * from './lib/server/auth-handoff'
export * from './lib/server/console-domains'
export * from './lib/server/dns-probe'
// Whether a name points at the tenant edge, for the verify route and the
// domains plugin's one-click DNS (AGL-3963).
export * from './lib/server/tenant-dns-check'
export * from './lib/server/sending-domains'
export * from './lib/server/sender-readiness'
export * from './lib/server/host-sending-domain'
export * from './lib/server/sending-domain-debt'
export * from './lib/server/sending-domain-recheck'
// The hosting seam itself, so a door can ask whether this deployment is able
// to register a name at all before it promises the caller one.
// `workspace-domains` re-exports the pieces its own callers share with it; the
// provider behind it is not among them.
export { domainProvider } from './lib/server/domain-provider'
export type {
  DomainProvider,
  DomainProviderId,
  DomainScope,
} from './lib/server/domain-provider'
export * from './lib/server/platform-domain-names'
export * from './lib/server/consume-once'
export * from './lib/server/csp-aggregate'
export * from './lib/server/data-storage-gate'
export * from './lib/server/contact-suppression'
export * from './lib/server/email-suppression'
// The double opt-in quarantine, after the module whose keying it shares and
// whose `filterTopicSendable` is the reader that makes it a quarantine rather
// than a stored fact.
export * from './lib/server/topic-subscriptions'
export * from './lib/server/email-unsubscribe-link'
export * from './lib/server/email-flow-gate'
// Side-effecting on purpose, for the reason `email-send-rate` below is:
// evaluating this module INSTALLS the marketing gate on `sendEmail`, so the
// unsubscribe header, the suppression check and the frequency ceiling reach
// every bulk sender without a call at each server entrypoint.
export * from './lib/server/email-marketing-gate'
// A consent group change (AGL-3320): the carries of the three stores above,
// and the executor that runs a change around them.
export * from './lib/server/consent-group-carry'
export * from './lib/server/consent-group-change'
// A person's refusal kept after the record it was written on is deleted
// (AGL-3338): the delete's write, the list gate's read, and the change's carry.
export * from './lib/server/retained-refusals'
export * from './lib/server/sms-keywords'
export * from './lib/server/document-id'
export * from './lib/server/collection-preview-token'
export * from './lib/server/edit-access-authz'
export * from './lib/server/edit-access-token'
export * from './lib/server/edit-hint-token'
export * from './lib/server/edit-hint-end'
export * from './lib/server/email-metering'
// Side-effecting on purpose (AGL-2409): evaluating this module INSTALLS the
// platform send-rate governor on `sendEmail`. Every server surface already
// imports this barrel, so nothing has to remember to call an installer.
export * from './lib/server/email-send-rate'
// Side-effecting on purpose, for the same reason (AGL-4145): evaluating this
// module INSTALLS the daily transactional ceiling on `sendEmail`, so a site's
// non-campaign mail is counted per organization per UTC day on every send
// path at once.
export * from './lib/server/email-transactional-ceiling'
// Side-effecting on purpose, for the same reason (AGL-3328): evaluating this
// module INSTALLS the deliverability preflight on `sendEmail`, so a recipient
// whose domain takes no mail is refused, and bulk mail behind a gateway that
// refused its sending domain twice is held, on every send path at once.
export * from './lib/server/email-deliverability'
export * from './lib/server/email-sender-reputation'
export * from './lib/server/erase'
export * from './lib/server/erase-person'
export * from './lib/server/dynamic-list-materialize'
export * from './lib/server/firebase-admin'
export * from './lib/server/free-workspace-cap'
export * from './lib/server/ga4-measurement-protocol'
export * from './lib/server/host-memberships'
// Connecting a name to a site, for the attach route and for plugins that
// bought the name (AGL-3961).
export * from './lib/server/host-custom-domain'
export * from './lib/server/custom-domain-redirects'
export * from './lib/server/host-visitor-records'
export * from './lib/server/list-members'
export * from './lib/server/lockdown'
export * from './lib/server/token-revocation'
export * from './lib/server/tenant-write-lockdown'
export * from './lib/server/outbound-send-review'
// The same review for a published page, read where it is composed (AGL-3356).
export * from './lib/server/hosted-page-review'
// Every hold, flag, lock and pause tells owners and staff through one seam (AGL-3368).
export * from './lib/server/risk-notice'
export * from './lib/server/host-email-tokens'
export * from './lib/server/notifications'
// Every operator alert raises through one entry point, and every health check
// remembers its state (AGL-3377).
export * from './lib/server/operator-alerts'
export * from './lib/server/operator-health'
export * from './lib/server/org-billing'
export * from './lib/server/organizations'
// Per-member permission overrides, org-wide and per site (AGL-4047).
export * from './lib/server/member-permission-overrides'
// Platform staff take no customer seat, and a workspace is asked to upgrade
// as a separate step after it is handed over (AGL-3466).
export * from './lib/server/staff-seat'
export * from './lib/server/upgrade-proposal'
export * from './lib/server/duplicate-activity'
export * from './lib/server/duplicate-resource'
export * from './lib/server/workspace-domains'
export * from './lib/server/membership-recover-throttle'
export * from './lib/server/password-reset-throttle'
export * from './lib/server/rate-limit-store'
export * from './lib/server/verify-email-cooldown'
export * from './lib/server/vercel-drain-signature'
export * from './lib/server/vercel-log-drain'
export * from './lib/server/visitor-write-rate-limit'
export * from './lib/server/card-payment-velocity'
export * from './lib/server/console-api-rate-limit'
export * from './lib/server/realm-plugins'
export * from './lib/server/release-flags'
export * from './lib/server/resolve-people'
export * from './lib/server/member-photo'
export * from './lib/server/personal-data-export'
export * from './lib/server/media-delivery'
export * from './lib/server/media-download-tokens'
export * from './lib/server/media-quarantine'
export * from './lib/server/media-signing'
export * from './lib/server/media-storage-path'
export * from './lib/server/safe-equal'
export * from './lib/server/media-strong-digest'
export * from './lib/server/media-tombstone'
export * from './lib/server/media-delivery-regeneration'
export * from './lib/server/media-variants'
export * from './lib/server/media-original'
export * from './lib/server/media-photo-links'
// The one-screen build for a client (AGL-3958): staff hold its record.
export * from './lib/server/client-build'
export * from './lib/server/serve-media-cdn'
export * from './lib/server/serve-plugin-fetch'
export * from './lib/server/configured-url-fetch'
export * from './lib/server/sso-break-glass-owners'
export * from './lib/server/sso-domain-policy'
export * from './lib/server/sso-enforcement'
export * from './lib/server/sso-provisioning'
export * from './lib/server/update-existing'
export * from './lib/server/contact-company-link'
export * from './lib/server/contact-email-index'
export * from './lib/server/upsert-contact'
export * from './lib/server/crm-records'
// The `nextTaskAtMs` a contact, a company and a deal carry, recomputed from
// their open tasks by every server-side task writer (AGL-2661).
// Where a one-to-one email's activity row lives and how the delivery
// webhook advances it (AGL-2615).
// A member's own addresses in a workspace, and the signed link that
// confirms one (AGL-2975).
export * from './lib/server/member-email-aliases'
export * from './lib/server/user-profiles'
// One answer to an account's name and photo, and the SSO sign-in fill of a
// blank Auth record (AGL-3721).
export * from './lib/server/account-identity'
// The one "New account" staff notice per account, keyed on the auth
// record's creation (AGL-3225).
export * from './lib/server/new-account-announcement'
export * from './lib/server/legal-acceptance'
// The person's decision about the platform's own product email, on their
// document and on the operator's marketing contact (AGL-3185).
export * from './lib/server/platform-marketing-consent'
