# Decision Log

The record of **pricing, packaging and policy decisions that bind code** — who
decided, when, and what evidence proves it. Append-only, newest first.

It exists because the change-control rule had nothing behind it. The rule in
`00-Pricing-Source-of-Truth` says a price or entitlement change must move
*together* across six places, the last being the Pricing Decision Log — and for
nine days nothing enforced that, so the whole retention/packaging arc
(AGL-1859 / AGL-1862 / AGL-1863) landed with no entry naming any of it
(AGL-1908). Worse, on 2026-08-24 the unenforced rule started **blocking real
work**: an agent found a live entitlement leak and declined to close it partly
because "AGL-1908's change-control rule requires publication legs I cannot do",
with no artifact anywhere saying what had already been decided.

---

## Repo or Drive — which half is which

Two documents, one decision. Get this backwards and you will either edit the
wrong copy or trust a green check that never looked at anything.

| | This file (`docs/DECISION_LOG.md`) | `Platform Docs/Pricing & Packaging/05-Pricing-Decision-Log` |
|---|---|---|
| Lives in | the **repo** (public) | **Google Drive**, shared drive |
| Holds | the index: decision, date, decider, evidence, scope | the full record: reasoning, arithmetic, alternatives considered, blast radius |
| Authority for a **pricing** decision | ❌ — points at Drive | ✅ **source of truth**, gdoc-first |
| Read by CI | ✅ `npm run check:decision-log` | ❌ — CI has no Drive credentials |
| Covered by `check:no-tax-identifiers` | ✅ | ❌ — it scans **tracked git files** and nothing else |

**Consequences worth stating plainly:**

* **Drive is outside every repo guard.** `check:no-tax-identifiers`,
  `check:contact-addresses`, `check:brand-literals` — all of them sweep
  `git ls-files`. Nothing on the shared drive is scanned by any of them.
* **This repo is PUBLIC.** No taxpayer numbers, account identifiers, keys or
  personal data in a file **or in a commit message**. The guard reads files
  only; a commit message had to be rewritten on 2026-08-24 before it was
  pushed. Sensitive identifiers live in Linear or Drive, never here.
* **gdoc-first** for anything that is also published: write the Drive document
  and the published page first, then bring the repo into line. Never the
  reverse. Same rule the legal documents run on
  (`apps/console/constants/legal-documents.ts`).
* Anything scoped `pricing` in this file **must** exist as a same-dated entry in
  the Drive log; `check:decision-log` asserts it whenever Drive is mounted, and
  says so out loud when it is not.

---

## The change-control rule, and what actually enforces it

Verbatim from `00-Pricing-Source-of-Truth` → "Change-control rule":

> Any price or entitlement change must move **together** across:
> `PLAN_PRICING` / `PLAN_ENTITLEMENTS` (code) → `setup-stripe.mjs` re-run
> (Stripe live + test) → Figma "Pricing · Demo · Sales" → `aglyn.com/pricing`
> **(hand-authored — must be edited)** → this doc + the Decision Log.

| Leg | Enforced by | Notes |
|---|---|---|
| code ↔ the locked pin ↔ Stripe live | `npm run check:pricing-drift` | the `LOCKED` pin is a second, deliberate copy |
| the generated `/pricing` compare table | `npm run check:pricing-tables` | plus `apps/console/specs/published-pricing-table-parity.spec.ts` |
| **a decision is on record** | **`npm run check:decision-log`** | this file; the leg AGL-1908 was filed about |
| `setup-stripe.mjs` | ⛔ **nothing** | a hand-maintained fourth copy of the price set |
| Figma "Pricing · Demo · Sales" | ⛔ **nothing** | frame `92:107` is known stale — see 2026-08-18 below |
| `aglyn.com/pricing` | ⛔ **nothing automatic** | hand-authored besigner content on the `aglyn-marketing` host; AGL-1885's pass runs against the **live page after** a republish |

`check:decision-log` compares the **parsed values** of `PLAN_PRICING`,
`PLAN_ENTITLEMENTS`, both metered rate tables, `METERED_MARKUP` and the two
add-on constants between `origin/production` and the working tree. If any of
them moved and this file did not move with them, it exits 1 and names the keys.
Comments and refactors move freely — a path-level guard would have demanded a
pricing decision for `d393d34a9`, a docblock, and a guard people route around is
worse than none.

**To add an entry:** copy the shape below. All three fields are required and the
guard refuses an entry missing any of them — *"Decided by"* is what separates a
decision from an opinion, *"Evidence"* is what lets the next reader check it
rather than believe it, and a log that records a **guess** as a decision is
worse than no log.

```md
## YYYY-MM-DD — one line saying what was decided

- **Decided by:** who, when, and how they were asked
- **Scope:** pricing | packaging | policy | legal | tax | commerce (comma-separated)
- **Evidence:** commit SHAs, file paths, Linear ids
```

⚠️ Recording a decision here **is not** deciding one. Nothing in this file may
introduce a price or an entitlement the account owner has not chosen.

---

## 2026-12-14 — Starter and Pro can be bought at the yearly price paid monthly, on a 12-month commitment (AGL-4286)

A third way to pay for Starter and Pro, beside monthly and yearly: the yearly rate (`basePriceAnnualMonthlyUsd`), charged each month, on a 12-month commitment. No charged price changes and `PLAN_PRICING` is untouched; the option is a new monthly Stripe price per plan at one twelfth of the yearly one (`aglyn_{plan}_{version}_yearly_monthly`, env `STRIPE_PRICE_{PLAN}_YEARLY_MONTHLY`), on the plan's existing product. The term is `BillingTerm = 'month' | 'year' | 'yearMonthly'` (`billing-term.ts`). (1) The customer agrees to the commitment on a required tick-box at the confirm step, and the checkout and the plan switch refuse to start one without it; who agreed, when and to which wording is recorded on the subscription. (2) Cancelling inside the term stops the renewal, not the payments: Stripe's `cancel_at` is set to the term end, the plan stays on and bills monthly until then, and it can be resumed before that date. In the term's last month a cancel is an ordinary period-end cancel. (3) Inside the term a step down to a smaller plan, or a move to plain monthly, waits until the term's last month; an upgrade, and a move to yearly paid once, are allowed at any time. (4) The term renews for another 12 months unless cancelled first. (5) Add-ons and metered usage bill at their ordinary monthly prices. (6) Sold on Starter and Pro only. (7) Behind the per-workspace release flag `release_yearly_paid_monthly`, off by default until the Terms of Service that describe the commitment are published; a subscription already on the option is honoured whatever the flag says.

- **Decided by:** the account owner, 2026-12-14, in the session chat: asked whether to add the option after a walk-through of how other platforms hold a customer to an annual plan billed monthly, and answered to build all of it.
- **Scope:** pricing, packaging, policy
- **Evidence:** `libs/aglyn/src/lib/app-utils/billing-term.ts`; `apps/console/utils/server/subscription-commitment.ts`; `/api/billing/checkout`, `/api/billing/subscription`, `/api/billing/webhook`; `apps/console/utils/purchase-confirm-quote.ts`; `apps/console/utils/subscription-period-notice.ts`; `planPriceIdForTerm` in `libs/tenant/data/admin/src/lib/server/billing-addons.ts`; `tools/scripts/setup-stripe.mjs`; `tools/scripts/lib/pricing-drift.mjs`; `apps/console/specs/subscription-yearly-paid-monthly.spec.ts`, `apps/console/specs/checkout-yearly-paid-monthly.spec.ts`; `docs/PRICING_SURFACES.md`; AGL-4286.

---

## 2026-11-30 — Custom contracts' self-serve additions and usage billing: no default usage ceiling, usage billed monthly even on yearly deals, below-floor rates warned not refused, usage rates negotiable or cost + 30% (AGL-4233)

A Custom deal can carry a rate card at `org.entitlements.contract` (`OrgContractTerms`): its additions sell self-serve at the deal's rates (the public Pro rates unless negotiated), and usage past the contract can bill automatically. The six defaults the build left open are set. (1) No monthly usage ceiling by default: usage bills uncapped unless staff set a ceiling for the deal, which then returns the hard caps once the month reaches it and alerts staff (`usageCeilingMonthlyUsd` is `null` by default). (2) Usage billing starts the calendar month after it is turned on. (3) A yearly contract's usage is invoiced monthly, on its own invoice, not at renewal: it rides a separate monthly subscription on the same customer carrying only the monthly metered price (`ensureContractUsageSubscription`); a monthly contract keeps the metered item on its plan subscription. (4) A negotiated rate below cost + 30% at full use is warned, not refused: the save names the shortfall with the figures and succeeds when staff acknowledge it, recording who and when (`belowFloorAcknowledged`, and in the audit entry); a customer addition is rated with each acknowledged rate at its floor, so it is never held for review on account of a rate staff accepted. (5) Page views, media storage and form submissions past the contract are on or off per deal at cost + 30% by default, and staff may instead set a negotiated per-unit rate for any of them (`pageViewsUsdPer1k`, `mediaStorageGbMonthlyUsd`, `extraFormSubmissionsUsdPer1k`), subject to the same warning; the rollup and the customer's Billing estimate both use it. (6) Additions on an invoice-paid deal are usable as soon as confirmed, prorated onto the next invoice. A Custom deal without a rate card is unchanged.

- **Decided by:** the account owner, 2026-11-30, in the session chat, each of the six defaults asked separately.
- **Scope:** pricing
- **Evidence:** PR #2758 commits `f43bc353b7`, `2e5e7f8dad`, `22fb41a03a`, `bf7b052418`; `libs/aglyn/src/lib/app-utils/contract-terms.ts`; `readOrgContract`, `contractUsageBill`, `contractInfraBilledRatesUsd` and `CONTRACT_INFRA_RATE_KEYS` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `checkContractRates`, `settleContractRateCheck` and `contractAdditionFloor` in `libs/aglyn/src/lib/app-utils/full-use-cost.ts`; `apps/console/utils/server/contract-billing.ts`; `apps/console/utils/server/metered-backfill.ts`; `/api/admin/enterprise-contract`, `/api/admin/enterprise-billing`, `/api/billing/addons`, `/api/billing/report-usage`; `apps/console/utils/usage-metering.ts`; `apps/console/components/staff-org-contract-card.component.tsx`; `apps/console/components/billing/billing-metered-estimate.component.tsx`; `docs/PRICING_SURFACES.md`; AGL-4233.

---

## 2026-11-26 — Phone is a $15 a month add-on on Starter and Pro: one number, unlimited calls within the US and Canada, unlimited voicemail with transcription, 300 texts included and texts past them at cost + 30% (AGL-4251)

Phone gives a workspace a business number (its own Twilio subaccount) with calls forwarded to the team's cells, voicemail and two-way texts. It is one org-wide add-on, `seatAddons.phone` (0 or 1), at `PHONE_ADDON_MONTHLY_USD` = $15 ($180 a year), on Starter and Pro only (`planSellsPhone`). One unit switches on `features.phone` and adds 300 to `phoneTextsPerMonth`; texts past it are an infrastructure meter at cost + 30% kept after card fees (`perPhoneText`: $0.0113 cost, $0.016 billed), withheld while `release_phone` is off for the workspace. Calls within the US and Canada and voicemail with transcription are unlimited: `phoneMinutesPerMonth` is unlimited, minutes are counted for the cost model only (`ORG_COGS_UNIT_RATES_USD.perPhoneMinute` $0.025) and never billed. Fair use in code: US and Canadian numbers only, and a per-workspace hourly ceiling on calls and texts placed. Nothing is sold until the flag is on for a workspace and `STRIPE_PRICE_PHONE` is set.

- **Decided by:** the account owner, 2026-11-26, in the session chat: the $15 add-on with a Twilio subaccount per workspace when approving the day's feature plans, then the included pool set to match the ShopDigits Shopify app's (one number, unlimited US and Canada calls, unlimited voicemail and transcription; texts unstated, so the 300 pool stays).
- **Scope:** pricing, packaging
- **Evidence:** `PHONE_ADDON_MONTHLY_USD`, `planSellsPhone` and `ORG_COGS_UNIT_RATES_USD` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `ADDON_KINDS` in `libs/aglyn/src/lib/app-utils/bundle-intent.ts`; `METERED_UNIT_RATES_USD` and `METERED_BILLED_RATES_USD` in `apps/console/utils/usage-metering.ts`; `libs/plugins/phone/src/lib/declarations.ts`, `usage-axes.ts`, `plan-entitlements.ts` and `constants/usage.ts`; `tools/scripts/setup-stripe.mjs`; AGL-4251.

---

## 2026-11-24 — The retired plans (Business, Scale, Advanced, Agency) are removed from the product (AGL-4245)

Pricing v4 (2026-11-03, AGL-4126) stopped selling Business, Scale, Advanced and Agency but kept their entitlement and price rows so a workspace still stored on one resolved as before. None is: a read-only production check on 2026-11-24 found no workspace on a retired plan by stored plan, staff comp, pending upgrade or pending downgrade, no release flag targeting one, no active Stripe price for one, and the only two subscriptions ever on one already canceled. The 24 retired Stripe products were archived the same day. So the four plan ids are removed from the product outright: `OrgPlan` is `free`, `starter`, `pro` and `enterprise` (Custom), and every entitlement row, price row, label, support tier, plugin band, guard pin and Firestore rules list that existed only for them is deleted. There is no data migration. One read-time safety net remains, `normalizeStoredPlan`: a stored plan, a comp or a Stripe `metadata.plan` that still names a removed id reads as Pro, the plan every one of their features moved into, and anything else unknown keeps reading as Free; staff can no longer store or comp one. Nothing a current customer pays or receives changes.

- **Decided by:** the account owner, 2026-11-24, in the session chat: the retired plans are removed from the product outright, leaving Free, Starter, Pro and Custom.
- **Scope:** pricing, packaging
- **Evidence:** `OrgPlan` in `libs/aglyn/src/lib/foundation/definitions/org-billing.types.ts`; `PLAN_ENTITLEMENTS`, `PLAN_PRICING`, `PLAN_LABELS`, `PLAN_LADDER` and `normalizeStoredPlan` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; the plugin plan tables; the `LOCKED` pins in `tools/scripts/check-pricing-drift.mjs`; the CRM suite lists in `cloud/firebase-firestore.rules`; AGL-4245.

---

## 2026-11-24 — Per-sale platform fees come down: Starter 1% physical / 3% services and digital, Pro 0% / 1%, Custom unchanged at 0% (AGL-4245)

| Plan | Physical goods | Services and digital |
| -- | -- | -- |
| Starter | 2% → **1%** | 5% → **3%** |
| Pro | 0.5% → **0%** | 3% → **1%** |
| Custom | 0% (unchanged) | 0% (unchanged) |

Stores now take payments on their own Stripe account, and Stripe bills the store for them, so the platform pays no Connect account or payout fees on those sales and Pro's 0.5% physical fee no longer covers any cost. Lowering every rung makes selling on Aglyn cheaper next to other site builders while the fee stays the usage price of the selling features. Free stays 0% / 0%, and a Free workspace given commerce by a per-org override is still charged Starter's rates, now 1% / 3%. A sale that still runs through the platform's account (a destination charge) keeps its floor: its application fee is never below what Stripe charges the platform for it (`saleApplicationFeeCents`), so a 0% rate never runs at a loss. The retired plans (Business 0% / 2%, Scale 0% / 1%, Advanced and Agency 0% / 0%) are not changed. These are price decreases, so `/pricing`, the calculator and the comparison pages are republished once billing carries them, after the owner approves the before → after rows.

- **Decided by:** the account owner, 2026-11-24, in the session chat: Pro's physical fee 0.5% → 0% for stores on their own Stripe account, Pro services and digital 3% → 1%, and Starter lowered as well, to 1% physical and 3% services and digital.
- **Scope:** pricing
- **Evidence:** `PLAN_ENTITLEMENTS.starter` and `PLAN_ENTITLEMENTS.pro` (`transactionFeePhysicalPct`, `transactionFeeDigitalPct`) in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; the `LOCKED.ladder` pin in `tools/scripts/check-pricing-drift.mjs`; `tools/marketing/pricing-copy/tables.json`; the docs and console copy that quote the rates; AGL-4245.

---

## 2026-11-16 — Overage audit corrections: Starter email billed past 1,000 from November 2026, Free email capped at 300 a month, Free keeps 100 people for the CRM, API billed by size, Starter's extra site $25, Starter CRM records stop at Pro's band, retired API overage $0.50 (AGL-4227)

After an audit of every overage line against cost and the upgrade path (the rule: overage above cost, and upgrading cheaper at heavy use):

- **Starter email** — every email on the cost meter (receipts, notices, workflow and one-to-one CRM mail) is billed past **1,000 a month at $2.50 per 1,000** (`INCLUDED_EMAIL_SENDS_BY_PLAN`, `PLAN_PRICING.starter.extraEmailSendsUsdPer1k`); the campaign band stays 0. It bills through the same rollup line as Pro's email, **counted from November 2026**: behind `BILL_EMAIL_SEND_OVERAGE_FROM` AND its own `BILL_STARTER_EMAIL_SENDS_FROM`, which production sets to `2026-11` (unset = measured and withheld; no month before it is ever charged, however late it is swept). Billing November measures the whole month's count against the 1,000, including mail sent before the page showed the price on 2026-11-16; the owner accepted that knowingly, since no Starter workspace has sent more than 8 emails in any month. The page states no start date: the Starter cell is $2.50. (A proposed stopgap lowering the daily transactional abuse ceilings to 250 / 50 was withdrawn the same day; they stay Starter 1,000 and Free 200.)
- **Free email** — a **hard cap of 300 emails a month** (`EMAIL_SENDS_MONTHLY_CAP_BY_PLAN`, `resolveMonthlyEmailCap`), counting everything on the cost meter; sign-in, verification, invitation, password-reset and security mail are exempt and never counted. Free legitimately sends about 40 a month (its form submissions' notices and confirmations); 300 costs at most $0.27 a month. Past it, mail is not sent and not sent later; sending resumes on the 1st (UTC). Counted from ship, so it never refuses for mail sent before it. The owner sees the count, the cap and every refused email on Billing → Usage and in the usage alerts, with the upgrade path. A refused email is never recorded or metered as sent (orders, bookings, gift cards, dropship suppliers, loyalty, returns, workflows).
- **Free's captured people** — a plan that sells no CRM records past its band (Free) keeps at most its band of people for the CRM: **100, contacts and filed leads together** (`captureAdmitsPerson`, the by-hand path's `checkCrmRecordsQuota`). Past it a capture adds no new contact or lead; the form entry is still saved under Forms, the visitor sees the normal confirmation, and a person already kept is still updated. Nothing is back-filled after an upgrade. Counted from ship: a workspace already past it keeps everything. Paid plans meter as before, Starter to its 10,000 ceiling.
- **API request size** — every plan: **one billed unit per started 256 KB** of the larger of request and response, on the monthly counter, the ceiling and the meter; the per-minute limits still count calls; MCP protocol messages are never weighed, a tool call is weighed like its REST call. `X-Api-Billing-Units` on every response; `/v1/usage` reports `unitBytes`.
- **Starter extra site $20 → $25**: three Starter sites now cost more than Pro on both intervals. **No grandfathering**: $25 for everyone once `STRIPE_PRICE_STARTER_EXTRA_HOST_V2[_YEARLY]` names the new price (per interval); until then it is sold and quoted at $20 so no one is quoted one figure and charged another. An extra-site item on the old price moves onto the new one the next time its quantity changes (none exists today: no Starter workspace holds an extra site).
- **Starter CRM records** are sold past 1,000 only up to **Pro's included 10,000** (`maxCrmRecords`); a new record past it is refused with an upgrade message, existing records stay and bill. Page views get **no** cap and keep billing at the pass-through rate on Starter as on Pro.
- **Retired plans' API overage** (Scale $0.35, Advanced and Agency $0.25) → **$0.50**; no subscription can be opened on them.
- Six stale code comments corrected.

- **Decided by:** the account owner, 2026-11-16, relayed through the session coordinator after the overage audit (corrections table rows 1–4, 7 and 9; rows 5 and 6 replaced by the CRM ceiling, page views uncapped).
- **Scope:** pricing, packaging
- **Evidence:** `plan-entitlements.ts` (`INCLUDED_EMAIL_SENDS_BY_PLAN`, `emailSendsBillingBand`, `API_BILLING_UNIT_BYTES`, `apiRequestBillingUnits`, `maxCrmRecords`, `crmRecordsRefusalMessage`, `PLAN_PRICING`, `EMAIL_SENDS_MONTHLY_CAP_BY_PLAN`, `resolveMonthlyEmailCap`); `transactional-email-ceiling.ts`; `email-transactional-ceiling.ts` (the month field on the ceiling's claim); `usage-metering.ts` (`emailOverageBillsForOrg`); `billing-addons.ts` (`REPRICED_ADDONS`, `addonChargedUnitUsd`); `apps/console/utils/api-v1.ts` (`chargeApiRequestSize`); `/api/v1` and `/api/mcp` routes; specs `email-overage-reaches-the-invoice.spec.ts`, `free-email-cap.spec.ts`, `crm-records-ceiling.spec.ts`, `starter-extra-site-reprice.spec.ts`, `api-request-guards.spec.ts`, `api-v1-workspace-rate-limit.spec.ts`, `mcp-billing-units.spec.ts`; AGL-4227. The price rises publish on `/pricing` before billing moves.

---

## 2026-11-16 — The API opens on Starter, billed by use and bounded: 500 requests, $3.00 per 1,000 past them, a 20,000 monthly ceiling, and a per-workspace rate limit on every plan (AGL-4226)

**Starter carries `apiAccess`** with 500 requests a month included and **$3.00 per 1,000** past them (six times Pro's $0.50, so Pro is the cheaper plan past about 17,900 a month on monthly prices and 13,500 on annual), up to a **hard monthly ceiling of 20,000** (`maxApiRequestsPerMonth`), so Starter's API overage is at most $58.50 a month between invoices. (First built at $0.50 and 50,000; the owner moved both after the overage audit the same day.) **Every plan gains a per-workspace limit across all keys** (`apiRequestsPerMinutePerOrg`) beside the per-key 120 a minute, because keys are free to create and the per-key limit alone put no ceiling on one workspace: Starter 120, Pro 600, the retired tiers 600 · 1,200 · 2,400 · 6,000, Custom unlimited unless its agreement sets a figure. A workspace whose API overage can never be collected — no live billing subscription, or a 100% whole-bill discount — stops at its included requests: Starter first, then every plan the same day, once a read-only production count found none of 275 workspaces in either state (the unbilled ones are staff comps, none calling the API; uncapped comps keep working). **Zapier hooks need `webhooks` as well as `apiAccess`**, so Starter gains no outbound events. Pro stays 1,500 included at $0.50 with no ceiling. The default request's cost is re-derived with the workspace window's read and write: `perApiRequest` $0.000117 → **$0.00012** (a cost-model input, not a price), which moves the tier-margin pins by tenths of a point; Starter's full-use margin is 22.5% of its annual price against a 22.4% floor.

- **Decided by:** the account owner, 2026-11-16, relayed through the session coordinator: open the API on Starter at 500 included, with the per-workspace rate limit, a monthly ceiling, the Starter-only unbillable rule and the Zapier `webhooks` gate built first. A pricing audit of Starter's overage rate and ceiling is running; both are written once each (`PLAN_PRICING.starter.extraApiRequestsUsdPer1k`, `PLAN_ENTITLEMENTS.starter.maxApiRequestsPerMonth`).
- **Scope:** pricing, packaging
- **Evidence:** `plan-entitlements.ts` (`apiRequestsPerMonth`, `apiRequestsPerMinutePerOrg`, `maxApiRequestsPerMonth`, `features.apiAccess`, `extraApiRequestsUsdPer1k`, `apiOverageRateUsd`, `checkApiRequestQuota`, `apiWorkspaceRateLimitPerMinute`, `perApiRequest`); `apps/console/utils/api-v1.ts` (`consumeWorkspaceRateLimit`, `refuseIfApiQuotaExhausted`); `libs/plugins/zapier/src/lib/server/{hooks-api,deliver}.ts`; specs `api-request-guards.spec.ts`, `api-v1-workspace-rate-limit.spec.ts`, `report-usage/route.spec.ts` ("Starter API overage reaches the meter"), `tier-margin-floor.spec.ts`; `tools/marketing/pricing-copy/tables.json` (regenerated; the Starter cells declared ahead of the frame); `apps/docs/api/rate-limits.md`; AGL-4226. The `/pricing` rows publish after this is in production, with the owner's approval of the before→after rows.

---

## 2026-11-16 — Accounting is on for every workspace, with QuickBooks Online and Xero; Xero stays on its free app plan

**`release_accounting` is on for every workspace.** Every plan that sells online can connect QuickBooks Online or Xero from the **Accounting** tab, at no extra cost, and every sale, refund, Aglyn fee and Stripe payout is posted to the accounts the business chooses. Each way a sale is paid posts as it was paid: card money through the Stripe clearing account, cash, room charges and marketplace sales moved on to a cash and other payments account, gift cards sold and spent on a gift card liability, store credit as a discount and tips on their own line. **Connect other accounting software** (through Codat) is not offered: no Codat key is set, and its guide says so. **Xero's app stays on Xero's free developer plan**, which allows five connected organizations and no card. No payment method is added to the Xero app: when a sixth business tries to connect Xero, the account owner adds a card, which moves the app to Xero's paid plan, and decides on any larger plan when it is needed.

- **Decided by:** the account owner, 2026-11-16, in the session chat: asked that QuickBooks be made to work completely and then turned on, chose to fix every payment type first, asked for a Xero test before turning it on, then chose to turn on both ledgers and to stay on Xero's free plan without a card until it is needed.
- **Scope:** commerce, packaging
- **Evidence:** `release_accounting` (`defaultEnabled: true`) in `plugins.config.json` and `plugin-release-flags.generated.ts`, `"enabled":true` in `cloud/firebase-remoteconfig.template.json`; the tender and settlement fix in #2685 (v1.23.0); production tests on 2026-11-16 against a QuickBooks Online test company and Xero's Demo Company (US): cash with a tip, card plus room charge, gift card spent, store credit, gift card sold, an online gift card redemption, an extra charge, a marketplace sale through the order-event path and a split refund, all posted on one sync run with the same balances in both ledgers.

---

## 2026-11-06 — Every store that sets up payments sells from its own Stripe account; only marketplace and Aglyn hardware sales stay on the platform

**`release_direct_charges` is on for every store.** A store that sets up payments gets a full Stripe account of its own, with Stripe billing it, the full Stripe Dashboard and the store as seller of record. Its sales are direct charges on that account: storefront checkout and cart, subscriptions and memberships, quotes, invoices and draft orders, reservations, online bookings, the register's card reader, Tap to Pay, typed card and QR card link, and bookings paid at the counter. The platform fee is the plan take only, taken as `application_fee_amount`: Starter 2% / 5%, Pro 0.5% / 3%, Custom 0%. Stripe bills its processing, and Stripe Tax where the store uses it, straight to the store's account, so **the card-rate pass-through in the entry below no longer applies to these stores.** That entry still governs every store that set up payments before this one, on the platform-managed (Express) account, and a store's account keeps the shape it was created with. Buy-now-pay-later stays excluded on every site checkout, the store's own account included: the same `excluded_payment_method_types` are sent on its sessions. Refunds and disputes are the store's, on its balance, and the platform returns its fee on a refunded share. Plugin marketplace sales and Aglyn's own hardware sales stay on the platform account as destination charges.

- **Decided by:** the account owner, 2026-11-06, in the session chat: asked for the move to direct charges, chose the store's own full Stripe account (Stripe bills the store), had the Terms rewritten and published (legal v24, §10.2(a)/(b) and §10.7), asked that it be on for every store rather than per organization, and asked that payments run through the platform only for the marketplace and similar, with the platform's transaction fees still taken.
- **Scope:** commerce, pricing, legal
- **Evidence:** `release_direct_charges` (`defaultEnabled: true`) in `libs/aglyn/src/lib/app-utils/release-flags.ts` and `"enabled":true` in `cloud/firebase-remoteconfig.template.json`, held together by `release-flags-template.spec.ts`; `DIRECT_CHARGE_ACCOUNT_PARAMS`, `saleChargeModel` and `connectedAccountHeader` in `libs/tenant/data/admin/src/lib/server/payment-provider.ts`; `sellerPaymentAccount` in `seller-payment-account.ts`; `SaleProcessingOptions.direct` in `plan-entitlements.ts`; `DIRECT_CHARGE_SITES` in `tools/scripts/check-facilitator-charge-shape.mjs`; #2430, #2437 (Terms v24 pin), #2439, #2444 (Connect webhook events), #2457 (in-person, refund fix), #2464; an end-to-end run in Stripe test mode on 2026-11-06 (setup, sale, refund, subscription, decline and a card-present register payment, all on the store's account); a live-mode account create confirmed on 2026-11-06.

---

## 2026-11-06 — No checkout on a site offers buy-now-pay-later; every online sale passes through the card rate (AGL-4198)

**Klarna, Afterpay and Affirm are excluded on every Checkout Session a site opens, and the processing pass-through on every site sale is Stripe's card rate, 2.9% + 30¢, instead of 6% + 30¢, with the fee never below what Stripe charges the platform for the sale.** This extends the 2026-11-05 entry below from quotes and invoices to storefront checkout (buy now and cart), subscriptions and memberships, reservation deposits, bookings, draft order links, the register's card link and marketplace listings. Plan takes do not move. The three methods leave the Payment methods card and its catalog, so a seller cannot turn them back on; a store's old choice for them is ignored. Still offered where the seller leaves them on: a card, Apple Pay, Google Pay, Link, Cash App Pay, Amazon Pay (2.9% + 30¢ on Stripe's US pricing, read 2026-11-05), and stablecoins (1.5%, opt-in). A storefront subscription's fee percent is re-priced to the card rate at its next renewal, as any pass-through change is (a $90 Business digital subscription: 8.34% to 5.24%). Not changed: the marketplace listing floor stays priced at the 6% rate, which now holds a margin above break-even ($3 against $2 at the card rate); lowering it is a separate pricing call. A card issued abroad adds Stripe's 1.5% international surcharge, which the card rate does not recover, as on the register. Aglyn's own plan billing is not a site checkout and is not covered by this entry.

**Not under water, decided 2026-11-06:** asked next that no plan run under water, and shown that the platform also pays Stripe 0.25% + 25¢ per payout and Stripe Tax's 0.5% where it calculates the tax, the owner chose to have those come out of the platform's take rather than be added on top. So every sale passes through 2.9% + 30¢ on top of the take, online and on a card reader alike, and the fee is never below everything Stripe charges the platform for the sale (card, payout, and Stripe Tax where it runs). A take that covers those costs leaves the seller at take + 2.9% + 30¢; a 0% take or a small sale is topped up to break even. Pro on a $4,000 sale: $136.30 for physical goods (the platform keeps $9.75 of its $20), $236.30 for services (keeps $109.75); a 0% plan pays $126.55 and the platform keeps nothing. The owner also asked whether the payout charge could be avoided: only by moving tenant storefronts to direct charges on the seller's own Stripe account, which reverses the marketplace-facilitator decision of 2026-08-24; left as a separate decision.

- **Decided by:** the account owner, 2026-11-06, in the session chat, choosing between keeping buy-now-pay-later on storefronts with the card rate on card payments and turning buy-now-pay-later off on every checkout: he chose to turn it off everywhere.
- **Scope:** commerce, pricing
- **Evidence:** AGL-4198; `libs/aglyn/src/lib/app-utils/buy-now-pay-later.ts` (`BUY_NOW_PAY_LATER_PAYMENT_METHOD_TYPES`, `excludeBuyNowPayLater`); `SALE_PROCESSING_PERCENT = CARD_PROCESSING_PERCENT`, `salePlatformCostCents` and `saleApplicationFeeCents` in `plan-entitlements.ts`; `resolveStorefrontPaymentMethodControls` in `commerce-payment-methods.ts`; `bookings/src/lib/server.ts`, `marketplace/src/lib/server/checkout.ts`, `commerce/src/lib/server/pos-order.ts`; specs beside each.

---

## 2026-11-05 — Quotes and invoices pay by card or wallet, never buy-now-pay-later, and pass through the card rate (AGL-4198)

**A quote's or an invoice's pay link, and a draft order's payment link, always exclude Klarna, Afterpay and Affirm, and their processing pass-through is Stripe's card rate, 2.9% + 30¢, instead of the 6% + 30¢ buy-now-pay-later rate.** The platform take does not move. Still offered on those links: a card, Apple Pay, Google Pay, Link, Cash App Pay and Amazon Pay (each 2.9% + 30¢ on Stripe's published US pricing, read 2026-11-05) and stablecoins (1.5%) when the seller turns them on. What a seller switched off stays off. Storefront checkouts and bookings are unchanged: they still offer buy-now-pay-later and still pass through 6% + 30¢ (`SALE_PROCESSING_PERCENT`); whether they follow is the account owner's open call. A card issued abroad adds Stripe's 1.5% international surcharge, which the card rate does not recover, the same as the register's card payments. On a $4,000 quote on Pro the fee goes from $260.30 to $136.30 (physical goods) and from $360.30 to $236.30 (services).

- **Decided by:** the account owner, 2026-11-05, in the session chat, when asked whether quote payments should be pinned to cards: he asked that quotes and invoices be paid by card through Stripe, with no buy-now-pay-later.
- **Scope:** commerce, pricing
- **Evidence:** AGL-4198; `PAY_LINK_PROCESSING_PERCENT` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `PAY_LINK_METHOD_IDS` and `payLinkPaymentMethodControls` in `libs/plugins/commerce/src/lib/model/commerce-payment-methods.ts`; `quote-pay.ts` and `draft-order.ts` in the same plugin; `storefront-processing-recovery.spec.ts`, `commerce-payment-methods.spec.ts`, `quote-pay.spec.ts`, `draft-order-shipping.spec.ts`.

---

## 2026-11-05 — Site Care project price list: one flat price per job, agreed before work starts; landing page and logo or brand kit become flat

**Nineteen Site Care projects get one published flat price each; no plan, add-on or rate moves.** Pages: simple page (contact, reviews, an account page) $149, standard page (gallery, about, services list) $199, landing or service page $249, detailed page (comparisons, options) $349, home page $499, error and legal pages $199, redesign from $749. Store and content: online store setup $499, product list setup $349, blog setup $249, moving an article, images included, $29 each, point of sale setup $149, quotes and proofs setup $199. Brand and setup: logo or brand kit $349, header, footer and menus $249, photo prep $199, local search setup $499, redirects for old links $149, CRM and email setup $249. The 2026-10-19 starting points for a landing page ($249) and a logo or brand kit ($349) become those jobs' flat prices; the redesign stays "from $749", a floor. A job not on the list is still quoted as one flat number before work starts, as the 2026-10-19 entry set out. Unchanged: Site Care $49/mo ($588/yr), extra time $79 per started hour after the owner's yes, Managed Starter $74/mo ($65/mo billed yearly), and half up front above $500. On `/pricing` the list is a full-width panel under the add-on cards, so the Site Care card stays one short sentence long.

- **Decided by:** the account owner, 2026-11-05, in the session chat: he approved the fifteen added jobs and asked for a compact display, then approved the mockup and the rollout order and said to publish it. A client brief that needed every job priced prompted the list.
- **Scope:** pricing
- **Evidence:** the Drive Pricing Decision Log entry of the same date (the list, the reasoning, what stays unchanged); `tools/scripts/publish-pricing-site-care-project-prices.mjs` (one constant per price; dry run by default, `--write` cuts a new version, `--publish` moves the pointer); `docs/PRICING_SURFACES.md`, 2026-11-05 section; `tools/marketing/pricing-copy/copy-*.json`. No code constant, Stripe price or `plan_rates` variable carries a project price: a project bills as a one-off invoice.

---

## 2026-11-04 — Custom's saved forms per site are unlimited, as on Pro; Custom is never below Pro (AGL-4158)

**`PLAN_ENTITLEMENTS.enterprise.formsPerHost` moves from 500 (`FORMS_PER_HOST_CEILING`) to `UNLIMITED`.** Pricing v4 made Pro's saved forms unlimited (a saved form is a count with no cost term) and placed Custom above Pro, but Custom's row kept the finite fallback it had when it sat above Agency, so the top plan allowed fewer saved forms per site than the plan below it. A contract that wants a bound still sets the per-org `formsPerHost` override. No price moves and nothing changes in Stripe; the retired plans keep the rungs they were sold with.

- **Decided by:** the account owner, 2026-11-04, in AGL-4158 ("the Custom plan's saved-forms-per-site fallback is 500 where Pro is unlimited; Custom is never below Pro"), following the 2026-11-03 pricing v4 decision below that put Custom above Pro and made Pro's no-cost-term counts unlimited.
- **Scope:** packaging
- **Evidence:** AGL-4158; `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` (the `enterprise` row), pinned by `plan-entitlements.spec.ts` ("never puts Custom below Pro") and `apps/console/specs/forms-allowance-server-enforced.spec.ts`; `libs/native/contracts/billing-estimate-cases.generated.json` regenerated.

---

## 2026-11-03 — Pricing v4: four plans (Free, Starter, Pro, Custom); Pro at $49/$69 with the full platform and every count unlimited; 0.5% on physical sales; Aglyn AI as one add-on by the block (AGL-4126)

**Business, Scale, Advanced and Agency retire; Pro becomes the full platform priced by use; Enterprise is labeled Custom.** `SELF_SERVE_PLANS` is Free, Starter and Pro, with the custom plan (code id `enterprise`, label **Custom**) above them; the four retired plans are never sold again and their `PLAN_ENTITLEMENTS` / `PLAN_PRICING` rows stay, read-only (`RETIRED_PLANS`), so a stored plan, a comp and an old record still resolve. No subscription was on any of them. **Pro** is **$49 a month billed yearly ($588), $69 month to month** (from $39/$56; live prices `aglyn_pro_v4` and `aglyn_pro_v4_yearly`, the v2 pair kept as history). Every Business feature moves into Pro at no charge — scheduled publishing, multilingual sites, A/B testing, webhooks, the API with 1,500 requests a month at Business's $0.50 per 1,000 past it, members-only content, recurring billing and paid memberships, gift cards, and the deep AI model picks — and the counts with no cost term (pages, saved forms, variables, functions, workflows, redirects, products, records per dataset) and the add-on ceilings on seats, collaborators and datasets become unlimited. Pro's cost-bearing bands keep their size and meter past the band. **Workflow and action runs** get an overage rate, `perRun` at cost + 30% kept after card fees: **$0.02 per 1,000 runs** (`RUN_OVERAGE_USD_PER_1K`), on every plan with a runs band and the pass-through; Free and Starter keep every wall. **Fees:** Starter 5% digital / 2% physical; **Pro 3% digital / 0.5% physical** (from 0%), for the Stripe Connect account and payout fees the platform pays; Custom 0%. Pro at full use costs $28.94 against $47.55 net at $49 annual and $66.70 at $69 monthly. **Aglyn AI (decision 7)** is one add-on sold by the block, replacing the six AI tiers: a block is **5,000 credits for $10 a month** ($120 a year, no annual discount, like every add-on), bought in any quantity **up to 30 blocks** a workspace, on any paid plan sold (Starter and Pro; not Free, and Custom by agreement). A block adds its credits to the plan's included band, and past both the plan's own overage rate bills; at full burn a block costs $5 of provider spend against its $10, the 50% line floor. No subscription carried a tier.

- **Decided by:** the account owner, 2026-11-03, in chat: each of the nine decisions in the Drive entry of the same date put as a question with the recommendation first, every default accepted, and decision 9 (0.5% on physical sales) chosen after the Shopify comparison.
- **Scope:** pricing, packaging
- **Evidence:** the Drive Pricing Decision Log entry of 2026-11-03 and the proposal with its margin check, `Proposed/pricing-v4-four-plans-2026-11-01.md`; AGL-4126 and its code lanes AGL-4143 and AGL-4144. The block: `AI_CREDITS_PER_BLOCK` (5,000), `AI_CREDIT_BLOCK_MONTHLY_USD` (10) and `AI_CREDIT_BLOCKS_MAX` (30) in `libs/aglyn/src/lib/app-utils/ai-credit-blocks.ts`, with `AI_CREDIT_BLOCK_YEARLY_USD`, the lookup keys `aglyn_ai_credits` / `aglyn_ai_credits_yearly` and the env names `STRIPE_PRICE_AI_CREDITS` / `STRIPE_PRICE_AI_CREDITS_YEARLY`; `planSellsAiCredits`, `resolveAiCreditBlocks`, `aiCreditsQuotaPerUnit`, `aiCreditBlocksCreditsPerMonth` and `orgCanBuyAiCredits` in `plan-entitlements.ts`; the `aglyn_ai_credits` pair in `tools/scripts/setup-stripe.mjs` and its drift check in `tools/scripts/lib/pricing-drift.mjs`; the block's margin cases in `tier-margin-floor.spec.ts`. `SELF_SERVE_PLANS`, `RETIRED_PLANS`, `PLAN_LADDER`, `PLAN_LABELS.enterprise`, the Pro rows of `PLAN_ENTITLEMENTS` and `PLAN_PRICING`, `extraRunsUsdPer1k`, `RUN_OVERAGE_USD_PER_1K`, `runOverageSold` and `priceRunOverage` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; the commerce plugin's `storefrontSubscriptions` and `giftCards` from Pro; `AI_PLAN_MODEL_TIERS.pro`; the run gates in `libs/plugins/workflows`; `estimateRunOverage` in `apps/console/utils/usage-metering.ts`, billed by `report-usage`; the `LOCKED` pin in `tools/scripts/check-pricing-drift.mjs`; `tools/scripts/setup-stripe.mjs`; `apps/console/specs/tier-margin-floor.spec.ts` ("$47.55 net of Stripe, vs $28.94 cost"). The page, the calculator, Figma, the Terms and the native sign-up lists follow in the order `docs/PRICING_SURFACES.md` gives.

---

## 2026-10-19 — Site Care's included hour, its 15-minute block and the $79 extra-time rate take their code form (AGL-3959)

**No price moves and no figure is new.** The figures the two Site Care entries below already record become three constants, so the request panel, the request close, the owner emails and the extra-time invoice item all read one source: `SITE_CARE_INCLUDED_MINUTES = 60`, the included hour of small changes a month with no rollover (2026-10-18 entry); `SITE_CARE_INCLUDED_BLOCK_MINUTES = 15`, the 15-minute block, rounded up, that each request counts against the included hour; and `SITE_CARE_EXTRA_HOUR_USD = 79`, extra time at $79 per started hour, in whole hours rounded up and never below what the owner approved (both from the 2026-10-19 "beyond the hour" entry). `origin/production` predates all three, so their arrival is a move `check:decision-log` reads; this entry records it as the code form of those decisions, not a new one.

- **Decided by:** the account owner: the included hour on 2026-10-18, the 15-minute block and $79 per started hour of extra time on 2026-10-19, every figure confirmed on 2026-10-19 as the two Site Care entries below record. This entry adds no figure; it names the constants that carry them.
- **Scope:** pricing, packaging
- **Evidence:** AGL-3959 (PR #1820); `SITE_CARE_INCLUDED_MINUTES`, `SITE_CARE_INCLUDED_BLOCK_MINUTES` and `SITE_CARE_EXTRA_HOUR_USD` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`, read by the arithmetic in `libs/aglyn/src/lib/app-utils/site-care.ts` and the request close in `libs/tenant/data/admin/src/lib/server/site-care-requests.ts`, and watched as optional scalars in `tools/scripts/lib/decision-log.mjs`. The rate was on aglyn.com/pricing (version `4OlwBbptBB`) and in the Terms from Legal v17 before anything bills.

---

## 2026-10-19 — Aglyn AI is six tiers sold on their own to any paid plan, and every plan's included credits pay for all AI (AGL-3965)

**No price and no credit band moves; the add-on is decoupled from the plan.** The six price/credit pairs the Aglyn AI add-on was sold at per plan become **tiers** any paid plan may buy: **Spark** $9 / 4,000 credits, **Boost** $19 / 9,000, **Plus** $39 / 19,000, **Max** $69 / 34,000, **Ultra** $99 / 49,000, **Studio** $299 / 149,000 a month (yearly ×12, no discount, like every add-on). Studio is the top; more is an Enterprise contract. Free sells none. Enterprise keeps its contract figure: an Enterprise org's add-on still adds the 298,000 credits it always did (`ENTERPRISE_AI_ADDON_CREDITS_PER_MONTH`, twice Studio), and Enterprise buys no tier. **One pool for everything:** every plan's included `assistCreditsPerMonth` (Free 300, Starter 750, Pro 2,750, Business 7,500, Scale 10,000, Advanced 13,000, Agency 58,000) now pays for all of Aglyn AI, generation included (`features.aiGenerative` true on every paid plan; Free keeps its taste and its wall). A tier adds its credits on top of the plan's; past the pool the plan's overage rate bills per 1,000 credits unless the owner turned on the hard cap. Cost stays inside the floor: each included band was already priced at 100% burn in `tier-margin-floor.spec.ts`, and each tier keeps at most 50% of its price as provider cost. **Migration:** an existing add-on on plan X reads as the tier with plan X's old price and band (Starter → Spark … Agency → Studio), so nobody's bill or credits move; `migrate-ai-addon-tiers.mjs` moves each Stripe item to the tier price with the same amount (its live dry run on 2026-10-19 found the twelve per-plan prices and no subscription item on any of them). The `/pricing` compare row becomes "AI credits included / mo", and the Aglyn AI card shows the six tiers once.

- **Decided by:** the account owner, 2026-10-19 (~05:35Z and ~05:40Z, in the session's questions): the six tier names and their price/credit pairs, one pool for everything (the session's recommendation, which he picked), Studio as the top tier and the "AI credits included / mo" relabel (the session's defaults after he skipped those two boxes); and at ~14:10Z the go-live: create the live Stripe tier prices and run the subscriber migration. The Drive Pricing Decision Log entry of the same date holds the reasoning and the alternatives.
- **Scope:** pricing, packaging
- **Evidence:** AGL-3965; `AI_TIERS`, `LEGACY_AI_ADDON_TIER_BY_PLAN`, `ENTERPRISE_AI_ADDON_CREDITS_PER_MONTH`, `resolveAiTier` and `features.aiGenerative` on every `PLAN_ENTITLEMENTS` row in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` (replacing `PLAN_PRICING[*].aiAddonMonthlyUsd` and `AI_ADDON_CREDITS_PER_MONTH`); Stripe lookup keys `aglyn_ai_{tier}` / `aglyn_ai_{tier}_yearly` in `tools/scripts/setup-stripe.mjs`; `tools/scripts/migrate-ai-addon-tiers.mjs`; `apps/console/specs/tier-margin-floor.spec.ts` reasoning per tier.

---

## 2026-10-19 — Site Care beyond the hour: extra time by staff-recorded approval, flat-quoted projects by one-off invoice (AGL-3959, AGL-3970)

**A new rate and a new way to bill; no existing price moves.** Work past Site Care's included hour splits in two. **Extra time** (more of the same small changes in one month) is billed at **$79/hour in whole hours, always rounded up, and never less than the amount the owner approved**: any part of an hour is the full $79 (15 or 30 minutes of extra work bills one hour, $79; 70 minutes bills two, $158; approved two hours and took 70 minutes: billed two), while each request counts against the included hour in 15-minute blocks, rounded up; the timer's actual minutes are still logged and shown beside the billed figure. It is billed as an invoice item added to the org's subscription when the request closes (`invoiceItems.create` with the subscription), so it rides the next invoice; no Stripe meter and no customer-set cap, because a Care customer does not use the console. **Approval is recorded by staff, never clicked by the owner**: staff put the estimate and the rate on the request and record how and when the owner said yes, and the console emails the owner a confirmation that is the written record (the Terms say extra time bills at the published rate once approved, and that email is the notice). A request that runs over with no approval on file cannot close without "Ask the owner first" or "Absorb it" (no charge). **Time tracking adds no staff time**: opening a request starts a timer, closing asks for one number (minutes, prefilled from the timer, rounded up to the next 5), the owner gets a summary email (what changed, minutes used, minutes left or extra time billed), the request links to the publish that shipped it, and the month's sum is the statement on Billing and the invoice line. **Corrections and audit:** every minute entry, approval, charge and correction is an append-only dated row with who and why; staff can edit minutes with a reason until the invoice finalizes, void, credit or refund a charge from the request (never by hand in Stripe), add goodwill minutes, and send the owner a month statement on demand, and a scheduled reconciliation compares billed hours to the Stripe invoice items and raises an operator alert on any difference. A charge that cannot be traced or undone does not ship (AGL-3959, AGL-3970). **Projects** (anything that adds a page, form, design or campaign) are a flat quote, never hourly, paid by a one-off Stripe invoice with a hosted pay link on the owner's phone: half up front and half at launch above $500, full up front below; published starting points: landing page from $249, redesign from $749, logo or brand kit from $349; a quote is the estimated hours × the same $79/hour, rounded up to the whole hour, given as one flat number before work starts and fixed once given (an overrun is Aglyn's), and never below those starting points, which are floors; raised from a staff-console "Charge for work" on the staff org page; Stripe Tax applies `txcd_10103001`. A recurring "Site Care Plus" rung ($129/mo for about 3 hours) is **not built now**: it is added once three or more owners hit extra time most months. Guard rails: Care covers changes to what exists; nothing bills without the owner's recorded yes; every price goes on the pricing page before it bills. This replaces the 2026-10-18 entry's "no hourly overage" for extra time only.

- **Decided by:** the account owner, 2026-10-19, in the session chat, who chose the model (extra time per hour on the next invoice, staff-recorded approval with an emailed confirmation, time tracked as a by-product of the request, a bigger rung only once demand shows, projects flat-quoted by one-off invoice, corrections and audit), and the rounding: extra time bills in whole hours, always rounded up, and never below what the owner approved, and a project quote rounds up to the whole hour. The figures ($79/hour, 15-minute blocks rounded up against the included hour, the reuse of the $79 rate for project quotes, the $500 split line, the $249 / $749 / $349 starting points, Site Care Plus at $129 for about 3 hours) are the session's under that go-ahead and are marked ⚖️ in the Drive entry for him to change before they sell.
- **Confirmed by the account owner, 2026-10-19:** every figure in this entry ($79 per started hour in whole hours rounded up, the 15-minute block against the included hour, the reuse of the rate for project estimates, the $249 / $749 / $349 starting points, the $500 split line, Site Care Plus at $129 for about 3 hours, still deferred until three or more owners hit extra time most months); the ⚖️ marks are gone from the Drive entry. The rate and the starting points went on aglyn.com/pricing on 2026-10-19 (version `4OlwBbptBB`) before anything bills, and the Terms state them in §4.23 and §4.24 from Legal v17.
- **Scope:** pricing, packaging
- **Evidence:** the Drive entry of the same date holds the reasoning and the alternatives rejected (a Stripe usage meter, an owner-set cap or console approval button, hourly projects, building Site Care Plus now). Lands through the Linear project "Site Care: managed websites, sold at events and door to door": AGL-3959 amended (timer and one-number close, approval record and confirmation email, summary email, publish link, the overage invoice item on the subscription, the "Ask the owner first / Absorb it" close block, the monthly statement on Billing and as the invoice line description), AGL-3970 (staff "Charge for work": flat-quoted project invoice from the staff org page), and the project's 2026-10-19 update recording Site Care Plus as deferred with its trigger. The hourly rate and the project starting points join the Managed section on `/pricing` (AGL-3954) before the first charge.

---

## 2026-10-18 — Site Care: a managed-website add-on at $49/mo on every paid plan, sold build-first at events and door to door (AGL-3954)

**A new add-on; no existing price moves.** Site Care is a flat monthly add-on on any paid plan (Starter through Agency; not Free; Enterprise custom): Aglyn staff make the owner's site changes. **$49/mo, $588/yr on a yearly plan.** Included: small changes up to about one hour of staff work a month, done within 2 business days, minutes logged, no rollover. Quoted flat, never hourly: a new page, a new form, a redesign, brand work, photography, whole-site copy, ads. Never covered: plan capacity (a 26th page, a 6th form, campaign email, a second site are an upgrade). Pitched as one number, "Managed" (Managed Starter $74/mo, $65/mo yearly), billed underneath as plan + add-on, so the locked plan prices do not move. No build fee: the site is built first as a sales-trial comp, handed off with the bundle preselected, and the owner pays on their own phone; no card reader, and staff never type a customer's card.

- **Decided by:** the account owner, 2026-10-18, who approved the model (any paid plan, build first, one number, fair use over a hard count, payment on the owner's phone, hand off and propose as one action) and told the session to go ahead with the decisions. The figures ($49, about an hour, 2 business days, the $49-off event coupon) are the session's under that go-ahead and are marked ⚖️ in the Drive entry for him to change before the add-on sells.
- **Confirmed by the account owner, 2026-10-19:** every figure in this entry ($49/mo, $588/yr, about an hour, 2 business days, Managed Starter $74/mo and $65/mo yearly); the ⚖️ marks are gone from the Drive entry. Published to aglyn.com/pricing on 2026-10-19 (version `4OlwBbptBB`) before the live Stripe prices were minted (`aglyn_site_care_addon` / `_yearly`); the Terms carry the add-on as §4.21–§4.25 from Legal v17.
- **Scope:** pricing, packaging
- **Evidence:** the Drive entry of the same date holds the arithmetic, the tax treatment (Texas data processing, 80% taxable; the product carries `txcd_10103001`, the platform code every product carries, which gets the same Texas treatment; never `txcd_20030000`) and the alternatives rejected (minute-based tiers with hourly overage, a hard count of two, unlimited edits, a Launch fee, Starter-only, a card reader). Lands through the Linear project "Site Care: managed websites, sold at events and door to door": AGL-3954 (a flat `SITE_CARE_ADDON_MONTHLY_USD` and a `siteCare` seat add-on, `OrgSeatAddons.siteCare`, that switches the `siteCare` feature on through `resolvePurchasedAddons` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`, rather than a per-plan price; Stripe lookup keys `aglyn_site_care_addon` / `aglyn_site_care_addon_yearly`; a Managed section on `/pricing` published before the code sells it; a Site Care section of the Terms, Google Doc first), AGL-3955 (bundle checkout link with add-ons, interval and coupon), AGL-3956 (hand off and propose in one action), AGL-3957 (per-site photo link), AGL-3958 (one-screen client build on a phone), AGL-3959 (request intake and minutes log), AGL-3960 (Managed landing page and campaign), SAL-118 and SAL-119 (collateral and playbook). Not decided: a Managed + Marketing tier; the price of custom design work.

---

## 2026-10-06 — Reusable components per site: Free 1, every paid plan unlimited (AGL-3615)

**Packaging moves; no price does.** A new count, `componentsPerHost`, decides whether a site may create a reusable component: **Free 1**, and **unlimited** on Starter and every plan above it — the allowance those plans already had, so no paid plan shrinks. Before, a component rode the `reusableComponents` entitlement alone (Starter and up, no count), so a Free site could hold none. This follows the saved-form change the same day (AGL-3597): Free gets one so a Free site can save the header, card or footer it repeats.

- **Decided by:** the account owner, 2026-10-06, after the saved-forms ladder: a Free site should be able to create at least one reusable component, the way it now saves one form.
- **Scope:** pricing, packaging
- **Evidence:** `PLAN_ENTITLEMENTS.<plan>.componentsPerHost` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` (Free 1, every other plan `UNLIMITED`). The component create counts against it alone — `apps/console/app/api/hosts/resources/route.ts` (live documents only, since a deleted component keeps its document; nothing is counted on an unlimited plan), `libs/tenant/data/admin/src/lib/server/duplicate-resource.ts`, the marketplace install (`libs/plugins/marketplace/src/lib/server/install.ts`), the Besigner's "Save as reusable component" and `AI_DRAFT_BANDS.component` in `libs/plugins/ai/src/lib/jobs/ai-job-drafts.ts`. Refused at the create only, so a site over its allowance after a downgrade keeps every component. `reusableComponents` stays, Free off and Starter and up on, and now means components without a count: a per-org override that turns it on lifts `componentsPerHost` with it, so an org granted the feature before the count keeps unlimited components. The AI still draws a page's repeated items inline wherever the allowance is finite, since one component cannot hold every repeat a plan draws; Free's one is the member's to spend. Console: "0/1 components on your plan" on a Free site's Components page, an "N reusable component(s) per site" line on the plan cards, a "Reusable components" meter on per-site usage. `/pricing`: the existing "Reusable components" row's Free cell goes from "—" to "1" through `tools/scripts/publish-pricing-free-component-cell.mjs` (screen `v0clP6xQl-`), published before the code ships; the Figma Pricing frames still draw the dash, declared in `FRAME_STALE_CELLS` (`tools/marketing/build-pricing-tables.mts`). Specs: `plan-entitlements.spec.ts`, `components-allowance-server-enforced.spec.ts`, `free-tier-caps-refuse.spec.ts`, `duplicate-resource.spec.ts`, `install-entitlement-gate.spec.ts`, `reusable-components-provider.component.spec.tsx`, `billing-plan-cards.component.spec.tsx`, `published-pricing-table-parity.spec.ts`, `ai-job-drafts.spec.ts`. AGL-3615.

---

## 2026-10-06 — Saved forms per site: Free 1, Starter 5, Pro 25, Business 100, higher tiers 500 (AGL-3597)

**Packaging moves; no price does.** The saved-form allowance (`formsPerHost`) becomes a ladder. Before, Free carried **0** (the saved form rode the `reusableComponents` entitlement, Starter and up) and every paid plan carried **500**, `FORMS_PER_HOST_CEILING` — a technical ceiling that had been shown to customers as an allowance and listed on no pricing page. This supersedes the 2026-08-30 withdrawal of the forms ladder recorded further down.

- **Decided by:** the account owner, 2026-10-06, on seeing a Starter site offered 500 saved forms — far more than the tier is worth, and on no pricing page. Chose the recommended ladder over a tighter 1/3/10/50 and a looser 1/10/50/200. Free gets 1 so a Free site, and the guided AI site start, can create a real Aglyn Form; components stay Starter and up.
- **Scope:** pricing, packaging
- **Evidence:** `PLAN_ENTITLEMENTS.<plan>.formsPerHost` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` (Free 1, Starter 5, Pro 25, Business 100, Scale/Advanced/Agency/Enterprise `FORMS_PER_HOST_CEILING` = 500); the form entity decoupled from `reusableComponents` in `apps/console/app/api/hosts/resources/route.ts`, `libs/tenant/data/admin/src/lib/server/duplicate-resource.ts` and `AI_DRAFT_BANDS.form` in `libs/plugins/ai/src/lib/jobs/ai-job-drafts.ts`; refused at the create only, so a site already over its new allowance keeps every form (`apps/console/utils/over-limit.ts`); a "forms per site" row on the console plan cards and "Saved forms" on the usage meters; `tools/scripts/publish-pricing-saved-forms-row.mjs` adds the "Saved forms per site" row to `/pricing` (screen `v0clP6xQl-`). Specs: `plan-entitlements.spec.ts`, `forms-allowance-server-enforced.spec.ts`, `free-tier-caps-refuse.spec.ts`, `duplicate-resource.spec.ts`, `billing-plan-cards.component.spec.tsx`, `forms-page-header-actions.spec.tsx`, `ai-job-drafts.spec.ts`. Submissions (`formSubmissionsPerMonth`) are unchanged. AGL-3597.

---

## 2026-10-06 — Free AI has no account-age hold: a new account may generate at once (AGL-3591)

- **Decided by:** the account owner, 2026-10-06, after a new paid-search sign-up was offered "Start this site with AI" on its first Setup page and the 24-hour hold would have refused "Plan my site": remove the hold — the Free taste is 300 credits, and the refusal was losing new users at their first try.
- **Scope:** policy
- **Evidence:** `aiFreeMinAccountAgeHours` default 24 → 0 in `libs/plugins/ai/src/lib/runtime/ai-abuse-guards.ts` (the knob stays for self-hosters); `ai-abuse-guards.spec.ts`, `ai-gate.spec.ts`; `docs/RATE_LIMITING.md`; `apps/docs/docs/developers/self-hosting-environment.md`; `.env.selfhost.example`; AGL-3591. The 300-credit wall, the per-account daily cap, the per-address window and the platform daily ceiling are unchanged.

---

## 2026-10-05 — Private images served through the media CDN count toward bandwidth (AGL-3518)

- **Decided by:** the account owner, 2026-10-05, asked in session whether private images (signed, `no-store`, served by the media CDN on every request) should count: anything served through the CDN that is not page weight counts, the `/pricing` copy moving first but staying general rather than naming images. The team's own console preview is excluded.
- **Scope:** pricing
- **Evidence:** `countsTowardBand` in `libs/tenant/data/admin/src/lib/server/serve-media-cdn.ts`; `MediaSignatureAudience` in `media-signing.ts`; `apps/console/app/api/media/sign/route.ts`; `serve-media-cdn.bandwidth.spec.ts`; `ORIGIN_MEDIA_BANDWIDTH_SENTENCE`; `/pricing` screen `v0clP6xQl-` version `1rNY19KoQ7`; AGL-3518.

## 2026-10-02 — Video, audio and file downloads count 1.6× toward bandwidth (AGL-3474)

- **Decided by:** the account owner, 2026-10-02, approving the proposal on AGL-3474 that origin-served media count at a weight against both the bandwidth band and its overage, so it earns cost + 30% after Stripe's fee — serving and storing included. The weight is derived in code, not chosen.
- **Scope:** pricing, packaging
- **Evidence:** `ORIGIN_MEDIA_SERVE_COST_USD_PER_GB`, `ORIGIN_MEDIA_BANDWIDTH_WEIGHT`, `ORIGIN_MEDIA_BANDWIDTH_SENTENCE` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `pageViewsFromMediaBytes` in `media-bandwidth.ts`; `media-bandwidth.spec.ts`; `media-bandwidth-weight-copy.spec.ts`; `tools/marketing/pricing-copy/tables.json` (`metered.mediaNote`); `bandwidth.md`, `billing-and-plans/overview.md`, `media/overview.md`; AGL-3474.

**What it costs.** A decimal GB of video, audio or a file served from origin, at
the dearest region: Vercel Fast Data Transfer $0.35, Fast Origin Transfer $0.43,
GCS internet egress $0.111759 ($0.12/GiB list), function memory held while the
stream plays $0.016267 (2 GB × $0.0183/GB-hr × 1,600 s at 5 Mbit/s), an active-CPU
allowance $0.003683 (60 s at $0.221/hr), and 1,000 range requests $0.007 — **$0.918709**
($0.986456 a GiB). Storage is not in it: stored bytes are already billed as storage.

**The weight** is the smallest, in tenths, that satisfies both:

| Condition | Rule | Minimum |
|---|---|---|
| (a) overage | w × $0.83/1k views × (1e9 ÷ 1,037,107.2 B) × (1 − 0.029) ≥ 1.3 × $0.918709 | 1.5369 |
| (b) band | w × $0.63712 a GiB of band ≥ $0.986456 a GiB of media | 1.5483 |

So **1.6**. At 1.6 a GB past the band bills $1.2805 and keeps $1.2434 after the fee
against $1.1943 required; a band spent wholly on media costs $0.6165 per GiB of band
against the $0.63712 it was sized on. At 1.5 both fail.

**Page first.** It changes what a customer is billed, so `/pricing` must carry
the sentence before the promotion that bills it goes out.

## 2026-10-02 — Every plan covers its full-use cost plus 30% after Stripe's fee: per-site and purchasable bands cut, overage priced to keep 30% after card fees (AGL-3469, AGL-3476)

- **Decided by:** the account owner, 2026-10-01/02, in four answers: the full-use rule is cost + 30% (a markup, not a margin on price); overage keeps 30% after Stripe's fee; coupons never take a fully-used plan below cost; and the included count of anything a customer can buy more of — collaborators per site, team seats, datasets — is small (five to ten at most) so buying more is a real choice. The approved ladder is the one below. This entry supersedes the 2026-10-01 entries below it on the bands it names.
- **Scope:** pricing, packaging
- **Evidence:** `PLAN_ENTITLEMENTS` (`storagePerHostMb`, `bandwidthGb` Starter/Pro, `dataStorageMbPerOrg`, `emailSendsPerMonth`, `contactsPerHost` Business, `membersPerHost`, `managersPerOrg`, `datasetsPerOrg`), the forms plugin's `formSubmissionsPerMonth` and the CRM plugin's `crmEmailsPerDay`; `METERED_PRICE_MULTIPLE` and `publishedMeteredPrice` beside `METERED_MARKUP`; `METERED_BILLED_RATES_USD` and the estimate in `apps/console/utils/usage-metering.ts`; `apps/console/specs/tier-margin-floor.spec.ts` (rule raised from ≥ 0 to ≥ cost × 1.3; the seat term counts `hostLimit × membersPerHost + managersPerOrg`); the Sept-1 `LOCKED` pin ($0.0349, $0.83, $0.083); `tools/marketing/pricing-copy/tables.json` (regenerated); the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-3469, AGL-3476.

**What moved.** Storage per site Pro → Agency 5 · 10 · 15 · 20 · 20 GB (was 10 · 20 · 30 · 40 · 60);
bandwidth Starter 15 GB, Pro 25 GB (was 20, 30); form submissions per site Business → Agency
5,000 · 10,000 · 10,000 · 10,000; dataset storage Starter → Agency 512 MB · 2 · 10 · 25 · 50 ·
200 GB; campaign emails Pro · Business · Scale 2,500 · 15,000 · 25,000; Business CRM records
30,000; Starter one-to-one emails 35 a day; site collaborators per site Starter → Agency 2 · 3 ·
5 · 5 · 5 · 5; team seats Pro → Agency 3 · 5 · 5 · 10 · 10; datasets Starter → Agency 2 · 5 ·
10 · 15 · 25 · 50. Maxima and every add-on price unchanged; Enterprise's fallback stays Agency × 2.
Overage: storage $0.0338 → $0.0349 per GB-month, page views $0.80 → $0.83 and form submissions
$0.08 → $0.083 per 1,000.

**Why.** At 100% of every band the ladder only broke even (0.1–7.3% of the annual price), and
the collaborator seat term priced one site's population where the cap admits it on every site —
Agency's 250 a site across 100 sites was 25,000 people. Every tier now covers 1.30–1.32× its
full-use cost after Stripe's fee (22.4–23.3% of the annual price), and the pass-through keeps 30%
after the card fee rather than before it.

---

## 2026-10-01 — Vercel bills a decimal GB, Firestore is nam5, and an API request is a function: page views $0.80 and form submissions $0.08 per 1k, bandwidth and API bands re-sized (AGL-3444, AGL-1879)

- **Decided by:** the account owner, 2026-10-01, under the same day's "worst case everywhere" decision, asked to settle three open questions with facts and fix any that held: where production's Firestore is, which GB Vercel bills transfer in, and what a `/v1` request costs. All three held. Overage = cost × 1.3 rounded up to the cent; bandwidth bands = the largest multiple of 5 GB that clears the floor at the annual price after Stripe's fee; an API band that would take its plan under water re-sized the same way. This entry supersedes the 2026-10-01 entry below it on the two rates and the bands.
- **Scope:** pricing, packaging
- **Evidence:** the Firestore Admin API (`projects/aglyn-main/databases/(default)`: `locationId` `nam5`, `FIRESTORE_NATIVE`) and the Cloud Billing catalog (Read Ops North America 5 $0.0000006, Entity Writes $0.0000018; Iowa $0.0000003 and $0.0000009), read 2026-10-01; Vercel's docs (regional pricing, Fluid compute pricing, CDN usage, Blob pricing); `ORG_COGS_UNIT_RATES_USD` and `METERED_UNIT_RATES_USD` — `perPageView` 0.00035471473 → **0.00039902751**, `perFormSubmission` 0.000053846154 → **0.000061538462** (identical in both), `ORG_COGS_UNIT_RATES_USD.perApiRequest` 0.000002 → **0.000117**; `PAGE_VIEW_CDN_REQUEST_COST_USD` 0.00018374681 → **0.00021635711**; `PLAN_ENTITLEMENTS[*].bandwidthGb` and `.apiRequestsPerMonth`; `PLAN_PRICING.{advanced,agency}.extraApiRequestsUsdPer1k` → **0.25**; `TRANSFER_REPRICE_USD_PER_KB` and `READ_REPRICE_USD_PER_KB` in `tools/scripts/lib/page-view-rate-calibration.mjs`; the Sept-1 `LOCKED` pin ($0.80, $0.08); `apps/console/specs/tier-margin-floor.spec.ts`; `published-pricing-table-parity.spec.ts`, transcribed from `/pricing` version `4goVJMQCh9`; `tools/marketing/pricing-copy/tables.json` (regenerated); docs; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-3444, AGL-1879.

**The three facts.**

1. **Production's Firestore is `nam5`** (Admin API, 2026-10-01), at $0.06 per
   100,000 reads and $0.18 per 100,000 writes — twice the single-region
   list. One place in the model used the single-region price: the ~40 reads
   inside the page-view calibration. They are re-priced, per KB as the anchor
   has always carried them. The form-submission ledger, the run rate, the CRM
   seat and dataset storage were already at nam5; the contacts rate is an
   operator estimate not built from a per-read price, and at nam5 still
   covers ~333 reads a record a month.
2. **Vercel's GB is decimal.** Its docs never define a GB in bytes, never use
   GiB, and the one stated relation between prefixes is decimal ("5TB
   (5,000GB)", Blob pricing); the GCP catalog, by contrast, says "gibibyte".
   Taken as decimal — the dearer reading — a binary GB of included bandwidth
   is 1.0737 billed GB, so its transfer at the dearest region is $0.3758, not
   $0.35.
3. **An API request is a function.** Every `/v1` request is an invocation
   behind a CDN request that reads (key, rate-limit window, org, quota
   counter, scope, page) and writes (rate-limit window, usage counter) before
   it answers. `perApiRequest` was $0.000002 — about three reads — and
   counted none of the Vercel cost. Priced for a default page of 25 records
   at the dearest region and nam5, with the response at 3 KB a record (the
   largest mean document size measured on production across the collections
   `/v1` lists), it is $0.0001161, carried as **$0.000117**.

**Two omissions found and fixed on the way.** A page view's analytics beacon
is itself a function with two counter writes (0.4 s of CPU, 2 GB, $0.60/M,
2 × $0.0000018, 1 KB of origin transfer: $0.0000333 a view), and a form
submission's POST is a CDN request with bytes through the CDN and the
function ($0.0000064). Neither was in the model.

**The rates.**

| | Was (`4goVJMQCh9` live) | Now | Basis, per unit at the dearest region |
|---|---|---|---|
| Page views, per 1,000 | $0.70 | **$0.80** | weight $0.399028 + 57 requests $0.1824 + beacon $0.033263 = $0.614690 → ×1.3 = $0.7991 → $0.80; "Our cost $0.615385" |
| Form submissions, per 1,000 | $0.07 | **$0.08** | function $0.0000292 + CDN request $0.0000032 + transfer $0.0000032 + nam5 $0.0000234 = $0.0000590 → ×1.3 = $0.0767 → $0.08 |
| API requests over the band, per 1,000 (Advanced / Agency) | $0.20 / $0.15 | **$0.25 / $0.25** | the 50% retail floor over $0.117 is $0.234; Business $0.50 and Scale $0.35 already clear it |
| Storage, per GB-month | $0.0338 | $0.0338 | GCS, unchanged |

**The bands**, each plan at 100% of every band, the annual price net of
Stripe and the CRM terms counted. Bandwidth on $0.63712 an included GB
($0.41312 weight + $0.22400 requests); API bands cut to the dollars they were
sized to cost at $0.000002, the largest multiple of 500 requests inside them:

| Plan | Bandwidth, was → now | API requests, was → now | Annual at 100% | Monthly at 100% |
|---|---|---|---|---|
| Starter | 20 → **20 GB** | — | +0.2% | +34.0% |
| Pro | 35 → **30 GB** | — | +7.3% | +34.1% |
| Business | 55 → **45 GB** | 100,000 → **1,500** | +3.0% | +29.9% |
| Scale | 90 → **70 GB** | 300,000 → **5,000** | +1.7% | +28.4% |
| Advanced | 105 → **80 GB** | 1,000,000 → **17,000** | +0.4% | +24.5% |
| Agency | 485 → **395 GB** | 5,000,000 → **85,000** | +0.1% | +18.8% |
| Enterprise (fallback) | 970 → **790 GB** | 10,000,000 → **170,000** | no list price | no list price |

At this model the bands live on `4goVJMQCh9` read −0.9% (Pro) to −5.5%
(Scale) annually; Starter's 20 GB holds and does not move. Had the API bands
kept their size, Agency's 5,000,000 requests alone would cost $585 a month
against a $1,018.55 net annual price.

**What it leaves open.** A `/v1` page of 100 — the most a client may ask
for — costs about three times the default request priced here; the rate is
the default request and the ceiling is named, not priced. The 0.4 s function
duration is the one on record (the form-submission route), billed whole as
CPU, for the beacon and the API as well; nothing measures either.

**Existing subscribers.** As recorded in the entry below: no outside
organization holds a paid plan, so nothing is carried to a renewal.

**Published surfaces.** Republished on 2026-10-02, BEFORE any promotion
billed these figures: `/pricing` `4goVJMQCh9` → `-jejSg7GLa`,
`/alternatives/webflow` → `MmyN28bYIs`, `/use-cases/saas-websites` →
`x5iCQ0J0dn` (its API card no longer quotes a band), and the calculator's
variables. The parity spec's gaps were folded the same day.

**Confirmed 2026-10-02.** Asked directly, leading with the ~60× cut to
included API requests, whether every figure ships as committed in
`3bd7db0531` or the API part is kept or reverted, the account owner confirmed
all of it.

## 2026-10-01 — Every price and band holds its margin in Vercel's dearest region: page views $0.70 and form submissions $0.07 per 1k, bands re-sized again (AGL-3444, AGL-1879)

- **Decided by:** the account owner, 2026-10-01, after the band re-size earlier the same day priced an included gigabyte's CDN requests at Vercel's dearest region and its transfer at the cheapest: price every Vercel-billed cost at the dearest region — transfer, requests, and the function invocation inside any metered rate — raise the page-view overage so "at cost + 30%" holds in every region, and re-size the bands on that cost, each the largest multiple of 5 GB that clears the floor at the annual price after Stripe's fee. GCP-billed inputs stay as they are. This entry supersedes the two 2026-10-01 entries below it on the page-view rate and the bands.
- **Scope:** pricing, packaging
- **Evidence:** `ORG_COGS_UNIT_RATES_USD` and `METERED_UNIT_RATES_USD` — `perPageView` 0.00016153846 → **0.00035471473**, `perFormSubmission` 0.00005 → **0.000053846154** (identical in both tables), and `ORG_COGS_UNIT_RATES_USD.perRun` 0.000012 → **0.000013**; `PAGE_VIEW_CDN_REQUEST_COST_USD` 0.00011538462 → **0.00018374681**; `PLAN_ENTITLEMENTS[*].bandwidthGb` Starter **20**, Pro **35**, Business **55**, Scale **90**, Advanced **105**, Agency **485**, Enterprise fallback **970**; the transfer re-price named in `tools/scripts/lib/page-view-rate-calibration.mjs` (`TRANSFER_USD_PER_GB`), which `check:page-view-rate` reads; the Sept-1 `LOCKED` pin in `tools/scripts/check-pricing-drift.mjs` ($0.70, $0.07); `apps/console/specs/tier-margin-floor.spec.ts`; `published-pricing-table-parity.spec.ts`, transcribed from `/pricing` version `ZqxHI66ATZ`; `tools/marketing/pricing-copy/tables.json` (regenerated); `apps/docs/.../billing-and-plans/bandwidth.md`, `overview.md`; `docs/STRIPE_GO_LIVE.md`, `docs/PRICING_SURFACES.md`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-3444, AGL-1879.

**Two charged prices move, and the bands move again.** Every 1,000 page views
past a plan's band bills **$0.70** instead of $0.36, and every 1,000 form
submissions **$0.07** instead of $0.065. Storage stays $0.0338 per GB-month. No
plan price moves, and no Stripe object changes: the `aglyn_metered_usage`
meter carries the month's billed cents, and no Stripe object carries a band.

**Why the dearest region.** Vercel bills the CDN in the region that SERVES a
visitor — transfer $0.15–$0.35 per GB, requests past the 10M allowance
$2.00–$3.20 per million — and functions in their region at $0.128–$0.221 per
hour of active CPU and $0.0106–$0.0183 per GB-hour of memory. A plan cannot
choose where its visitors are, so the margin rule ("no plan under water at
any utilization", 2026-09-09) and the published "infrastructure cost plus a
30% margin" are both held at the dearest end.

**The Vercel-billed inputs, and what each became.**

| Input | Inside | Was | Now |
|---|---|---|---|
| CDN transfer | `perPageView` | $0.15/GB on the 1012.8 KB basis: $0.00016153846 a view | $0.35/GB: **$0.00035471473** (+$0.00019317627) |
| CDN requests | `PAGE_VIEW_CDN_REQUEST_COST_USD` | 57.7 at $2.00/M: $0.00011538462 | 57.42 at $3.20/M: **$0.00018374681** (the measured 57, pinned up to land on the cent) |
| Function invocation | `perFormSubmission` | $0.00005 (cheapest-region ledger $0.0000406) | 0.4 s all billed as active CPU at $0.221/hr, 2 GB at $0.0183/GB-hr, $0.60/M invocations, + the Firestore side: $0.0000526, ×1.3 = $0.0684/1k → **$0.07**: **$0.000053846154** |
| Fluid compute | `perRun` (cost only) | ~$0.000001 of compute: $0.0000118 → $0.000012 | $0.0000017 of compute: $0.0000125 → **$0.000013** |

**The overage, exactly.** ($0.354715 weight + $0.1824 for 57 requests at
$3.20/M) × 1.3 = **$0.6982** per 1,000, rounded up to the cent: **$0.70**,
the way the $0.36 was rounded. The request term is then pinned so the sum is
exactly $0.538462 a thousand and the billed figure exactly $0.70 — "Our cost
$0.538462 / You pay $0.70" on `/pricing`. The $0.73 estimate that preceded
this scaled the whole weight term by $0.35/$0.15; only its transfer share is
Vercel's, and the Firestore reads beside it do not move with the region.

| Per 1,000, billed past a band | weight | requests | cost | billed | over cost |
|---|---|---|---|---|---|
| Page views, priced basis, dearest region | $0.354715 | $0.183747 | $0.538462 | **$0.70** | +30.0% |
| Page views, as measured (748.5 KB), dearest | $0.262148 | $0.182400 | $0.444548 | $0.70 | +57.5% |
| Form submissions, dearest region | — | — | $0.052622 | **$0.07** | +33.0% |

**The bands, sized on $0.55748 an included gigabyte** ($0.36724 of weight and
$0.19024 of requests), each the largest multiple of 5 GB that keeps the plan
at or above zero at the annual price net of Stripe, every band at 100%, the
CRM terms counted:

| Plan | Sold until 10/01 | First re-size (10/01) | Now | Annual at 100%, first re-size at the dearest region | Annual at 100%, now | Monthly at 100%, now |
|---|---|---|---|---|---|---|
| Free | 2 GB | 2 GB | **2 GB** | no price | no price | no price |
| Starter | 50 | 35 | **20 GB** | −42.1% | **+10.2%** | +40.4% |
| Pro | 125 | 60 | **35 GB** | −29.4% | **+6.3%** | +33.4% |
| Business | 185 | 90 | **55 GB** | −18.2% | **+1.5%** | +28.8% |
| Scale | 290 | 145 | **90 GB** | −17.0% | **+0.1%** | +27.3% |
| Advanced | 345 | 175 | **105 GB** | −12.7% | **+0.4%** | +24.6% |
| Agency | 1,540 | 790 | **485 GB** | −16.1% | **+0.1%** | +18.8% |
| Enterprise (fallback) | 3,080 | 1,580 | **970 GB** | no list price | no list price | no list price |

At the dearest region the bands sold until 2026-10-01 read −44.4% (Advanced)
to −122.4% (Pro) annually and are under water monthly on every tier. At the
cheapest region the new bands read +9.9% (Advanced) to +44.1% (Starter)
annually. Starter and Pro keep more room than the others only because 5 GB is
a coarse step on a small band. Free does not move: the rule is a margin over a
price and Free has none; its 2 GB give costs $1.11 a month at the dearest
region, capped at 1×.

**Deliberately not changed.** Storage ($0.026/GB-mo, GCS) and every other
GCP-billed input — dataset storage, contacts, the Firestore reads and writes
inside a page view, a submission and a run — are priced as they were. Email
(the sending provider) and assist credits (the AI provider) are not
Vercel-billed. `perApiRequest` is priced off the reads behind a request and
carries no Vercel term to re-price, although every API request is also a
function invocation the model has never counted. The edge/ISR share inside
the 627 KB calibration (~$0.0000003 a view) is not re-priced separately; its
dearest-region difference is inside the cent the overage rounds up to.

**What it leaves open.** The calibration prices a Firestore read at $0.03 per
100,000 — the single-region list — while the database is in `nam5`, at $0.06;
GCP is outside this decision. And `perApiRequest` omits the function
invocation an API request is.

**Existing subscribers.** No outside organization holds a paid plan: on
2026-10-01 production was read and the only organizations carrying one are
the account owner's own four. Nothing is carried to a renewal; the rates and
bands apply from the production deploy.

**Published surfaces.** `/pricing` was republished on 2026-10-01 to version
`ZqxHI66ATZ` with the $0.36 rate and the first re-size, ahead of billing. The
final figures are republished the same way — before the promotion that bills
them — so the page never quotes less than production charges.

---

## 2026-10-01 — Included bandwidth bands re-sized past Vercel's 10M (AGL-3444)

- **Decided by:** the account owner, 2026-10-01, on AGL-3444, asked whether to shrink the included bandwidth bands now or wait, after AGL-1879 showed every annual plan under water at 100% of its bands once the platform is past Vercel Pro's 10,000,000 included CDN requests a month: shrink them now. The sizes below apply his standing 2026-09-09 rule — neither a monthly nor an annual plan under water at any utilization — at the dearest CDN request region; that region is the reading of "any utilization" this entry makes, and the cheapest-region alternative is recorded below.
- **Scope:** pricing, packaging
- **Evidence:** `PLAN_ENTITLEMENTS[*].bandwidthGb` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` — Starter 50 → **35**, Pro 125 → **60**, Business 185 → **90**, Scale 290 → **145**, Advanced 345 → **175**, Agency 1,540 → **790**, Enterprise fallback 3,080 → **1,580** (Agency × 2, the 2026-09-07 rule); Free unchanged at 2; `apps/console/specs/tier-margin-floor.spec.ts`, which now counts every included gigabyte's CDN requests at $3.20 per million (`cdnRequestTerms`) and pins every tier at 100% of every band on both intervals, the old bands at $0, $2.00 and $3.20 per million as a mutation, and the next 5 GB on every rung as under water; `apps/console/specs/published-pricing-table-parity.spec.ts` → *Bandwidth / mo*, pinning the live page apart from the code until the republish; `tools/marketing/pricing-copy/tables.json` (regenerated) and the stale Figma cells declared in `tools/marketing/build-pricing-tables.mts`; `apps/docs/.../billing-and-plans/bandwidth.md` and `overview.md`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-3444.

**No charged price moves.** Plan prices, the $0.36 page-view overage, the
storage and form-submission rates and every retail overage ladder are what
the 2026-10-01 (AGL-1879) and earlier entries left them. What moves is
**packaging**: six paid bandwidth bands and the Enterprise fallback beside
them, and with them the page views each band converts to and the abuse
ceiling at 3× the band.

**Why.** Past the hosting plan's 10M included requests the CDN bills $2.00 to
$3.20 per million by region, and a view makes 57.7 requests at the priced
basis. An included gigabyte (1,035 views at 1012.8 KB) then costs its weight,
$0.16724, plus its requests: $0.11946 at $2.00 and $0.19114 at $3.20 — so
$0.28670 to **$0.35838** all in, against the $0.16724 the bands were sized on.
The 2026-09-09 rule is stated at any utilization, and a band cannot choose
where its visitors are, so the bands are sized at the dearest region. Each
new band is the largest multiple of 5 GB that keeps the tier at or above zero
at the annual price, net of Stripe, with every band at 100% and the CRM terms
counted; the next 5 GB on any rung is under water.

| Plan | Band, before → after | Included views, after | Annual at 100%, old band ($2.00 / $3.20) | Annual at 100%, new band ($3.20) | Monthly at 100%, new band ($3.20) |
|---|---|---|---|---|---|
| Free | 2 GB → 2 GB | 2,071 | no price | no price | no price |
| Starter | 50 → **35 GB** | 36,236 | −9.7% / −32.1% | **+1.5%** | +34.8% |
| Pro | 125 → **60 GB** | 62,119 | −35.5% / −58.5% | **+1.2%** | +29.9% |
| Business | 185 → **90 GB** | 93,179 | −20.6% / −34.0% | **+0.3%** | +28.0% |
| Scale | 290 → **145 GB** | 150,122 | −17.3% / −28.9% | **+0.1%** | +27.3% |
| Advanced | 345 → **175 GB** | 181,182 | −11.6% / −19.8% | **+0.5%** | +24.7% |
| Agency | 1,540 → **790 GB** | 817,906 | −15.0% / −25.5% | **+0.1%** | +18.8% |
| Enterprise (fallback) | 3,080 → **1,580 GB** | 1,635,812 | no list price | no list price | no list price |

At the old bands and $3.20 per million, Pro (−11.7%) and Agency (−1.9%) were
under water at the monthly price too. At the new bands and $2.00 per million
the annual ladder reads +4.7% (Advanced) to +17.2% (Starter); inside the
allowance, +11.7% to +43.3%. At the realistic 25% of every band it reads
72.8–73.1% annual.

**Free does not move.** The rule is a margin over a price, and Free has none:
no band above zero clears it. Its 2 GB is a give, capped at 1× by the
bandwidth cap; counted at the dearest region it costs $0.72 a month per Free
workspace instead of $0.33.

**Alternative not taken: the cheapest region.** Sized at $2.00 per million
($0.28670 a gigabyte), the same rule gives Starter 40, Pro 75, Business 110,
Scale 180, Advanced 220, Agency 990 GB, and any traffic served from a dearer
region takes those tiers under water at 100%.

**What it leaves open.** The weight term prices transfer at the cheapest
region's $0.15 per GB; the dearest is $0.35. This entry applies the dearest
region to requests only, as the band-sizing question was put, and does not
re-price transfer.

**Existing subscribers.** Band enforcement reads `PLAN_ENTITLEMENTS` live:
`resolveOrgEntitlements` on the org document, which carries no subscription
period, decides the meter, the invoice's included allowance, the usage emails
and the abuse ceiling. So at the production deploy every subscription on a
paid plan, monthly or annual and mid-term, gets the smaller band, and traffic
past it bills at $0.36 per 1,000. ToS §4.7 says a change to an existing
subscription generally takes effect at the next renewal term. Applying it at
renewal is not automatic and is an open decision on AGL-3444: the cheap path
is a staff per-org `bandwidthGb` override at the old band for each live paid
subscription, removed at its renewal; the automated path needs the webhook to
clear a carried band at renewal. The AGL-1879 entry recorded that live Stripe
held no legitimate paying subscription on 2026-10-01.

**Published surfaces.** `/pricing`, the pricing calculator's per-plan site
variables and the four Figma frames still carry the old bands; they are
republished with the promotion that ships these, in the same pass as the
AGL-1879 page-view rate. The parity spec pins the gap until then.

---

## 2026-10-01 — Page-view overage $0.21 → $0.36 per 1k: a billed page view carries its CDN requests

- **Decided by:** the account owner, 2026-10-01, on AGL-1879, shown that past the hosting plan's 10,000,000 included CDN requests a month the $0.21 line is billed below cost, and asked whether to raise it to $0.36 per 1,000.
- **Scope:** pricing
- **Evidence:** `PAGE_VIEW_CDN_REQUEST_COST_USD` = 0.00011538462 in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` (new); `METERED_OVERAGE_COST_USD.perPageView` = `perPageView` + that term, and `METERED_BILLED_RATES_USD` = the overage cost × `METERED_MARKUP`, in `apps/console/utils/usage-metering.ts`, which `estimateMonthlyUsageCost` bills on; `METERED_UNIT_RATES_USD.perPageView` and `ORG_COGS_UNIT_RATES_USD.perPageView` both still 0.00016153846; published `$0.21 / 1,000` → **`$0.36 / 1,000`** (cost column $0.161538 → $0.276923), regenerated into `tools/marketing/pricing-copy/tables.json`; the Sept-1 pin in `tools/scripts/check-pricing-drift.mjs` moved with this entry; `check:decision-log` watches the new constant; the band ladder past the request allowance pinned in `apps/console/specs/tier-margin-floor.spec.ts`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-1879.

**A charged price moves.** Every 1,000 page views past a plan's included band
bills $0.36 instead of $0.21. No plan price, band or other meter moves, and no
Stripe object changes: the `aglyn_metered_usage` meter carries the month's
billed cents and both metered prices are $0.01 a unit.

**Why.** `perPageView` prices what a view weighs — transfer plus the reads
behind a render — and never priced what it REQUESTS, because the team has been
inside the CDN's included request allowance. Past 10M requests a month the CDN
bills $2.00 per million in its cheapest region and up to $3.20 elsewhere. A
cold load of the published page makes 57 requests, so the allowance is about
175,000 views a month across the whole platform, which runs out long before
the transfer allowance does. Past it, at $2.00 per million, a billed view
costs $0.2334 per 1,000 at the page as measured and $0.2755 at the 1012.8 KB
basis the rate is priced for: −11% and −31% at $0.21, +35% and +23% at $0.36.

**Why $0.36.** It is the priced basis plus its requests, at cost + 30%,
rounded up to the cent: ($0.161538 + $0.114) × 1.3 = $0.3582. The request
term is pinned at 57.7 requests at $2.00 per million against the measured 57,
so ($0.161538 + $0.115385) × 1.3 is exactly $0.36, and `/pricing` reads "Our
cost $0.276923 / You pay $0.36" — the "at cost + 30%" claim stays true of what
a billed view costs.

**Why a separate term, and not a bigger `perPageView`.** The two rate tables
stay identical; what they carry is the weight term, half of a pair with
`ESTIMATED_PAGE_TRANSFER_BYTES` that `check:page-view-rate` recovers a page
weight from. Folding a per-request charge into it would have the gate read a
1,736 KB page nobody serves and re-price every bandwidth band through the cost
of a gigabyte — a band-sizing change this decision does not make.

**What it leaves open.** The included bands are still sized on weight alone,
$0.16724 per GB. Past the request allowance a GB of included bandwidth costs
$0.28670, and at 100% of every band the annual ladder reads −9.7% (Starter)
to −35.5% (Pro) while the monthly ladder stays positive. That is a question
for whoever sizes the bands; the figures are pinned where the next band change
will move them.

**Existing subscribers.** ToS §4.7: a price change on an existing
subscription "generally takes effect at your next renewal term", with the
legally required minimum notice where law requires it. The rollup prices the
month it closes at the deployed rate, so the first month billed at $0.36 is
the first closed month rolled up after the production deploy. Live Stripe
held no legitimate paying subscription when this was decided.

---

## 2026-09-29 — Sequences is not sold: it stays internal to Aglyn's own organization and available to self-hosted installs

- **Decided by:** the account owner on 2026-09-29 (AGL-3409), closing the packaging question AGL-2976 left open: Sequences is not offered on aglyn.com-hosted workspaces at any price. It stays in use by Aglyn's own organization through its per-org grant, and is available to self-hosted installs, which bring their own Google Workspace OAuth client with an Internal consent screen.
- **Scope:** packaging
- **Evidence:** `features.outreach: false` on all eight rows of `PLAN_ENTITLEMENTS` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`, unchanged; no `PLAN_PRICING` field, add-on kind or Stripe price for it; `release_outreach` off by default in `libs/aglyn/src/lib/app-utils/release-flags.ts` and absent from `PUBLISHED_ON_IN_PRODUCTION` in `apps/console/constants/docs-release-flags.ts`; the Sequences doc's rolling-out disclosure and its Self-hosted installs section; the `GOOGLE_OUTREACH_*` rows of the self-hosting environment reference; AGL-3409, AGL-2976, AGL-2974.

**No price moves and no plan gains anything.** The entry below stands as the
state of the code: every tier carries `outreach: false`, and a workspace
reaches Sequences only through the per-org entitlement override. What changes
is that the override is no longer a stand-in for a packaging decision still to
come — not selling it IS the decision. So there is no Google app verification
and no security assessment to pursue: Aglyn's own mailboxes connect through an
Internal OAuth client, and a self-hosted install uses its own Internal client
in its own Workspace, which needs neither.

---

## 2026-09-28 — A sequence may count opens, per sequence and off by default: an HTML copy with a tracking image, for measuring a slice

- **Decided by:** the account owner, 2026-09-28, as written in AGL-3395 — opens on for a slice of sends, accepting that those sends lose the plain-text one-to-one look.
- **Scope:** policy
- **Evidence:** `OutreachSequenceSettings.countOpens`, default `false`; `libs/plugins/outreach/src/lib/engine/open-tracking.ts`; `model/sequence-report.ts` (the caveats); the Sequences doc's Count opens section; AGL-3395.

**This narrows the 2026-09-22 entry below; it does not reverse it.** Every
sequence stays plain text unless a member turns **Count opens** on for it, and
the report still says opens are not measured for every sequence with it off.
On, each send is `multipart/alternative` — the plain-text part unchanged, and
the same text as HTML with a 1×1 image on the short-link host. Gmail's image
proxy counts as the reader's open, since Gmail fetches only when the message is
opened; Apple Mail Privacy Protection (which prefetches on delivery), Yahoo's
proxy, scanners and fetches within 30 s of delivery are counted apart and kept
out of the rate, as scanner clicks are.

---

## 2026-09-23 — A tracked sequence link is on the sending domain's own `links.` host, by the sending-domain process

- **Decided by:** the account owner, 2026-09-23, in AGL-3306: the host follows the `links.` convention campaign mail's provider tracking already uses, and the feature is generic — any organization, and any self-hosted install, sets one up through the product.
- **Scope:** policy
- **Evidence:** `libs/shared/util/email/src/lib/tracking-host.ts` (policy), `libs/tenant/data/admin/src/lib/server/tracking-hosts.ts` (record, domain-driver attach, HTTPS probe), `libs/plugins/outreach/src/lib/routes/link-domain-routes.ts` and `components/link-domains-card.tsx` (Sequences → Mailboxes → Link domains), the tracking-host branch of `apps/console/middleware.ts`, and the `Click-tracking link bypass` rule in `tools/scripts/lib/firewall-posture.mjs`; AGL-3306.

**A link reads `https://links.<the mailbox's domain>/<id>` once that host verifies, and `<console>/api/outreach/l/<id>` until then.** The host is attached by the deployment's domain driver (`AGLYN_DOMAIN_PROVIDER`, scope `console`) and served by the console app by `Host`, so it works on any deployment; verification fetches `/_aglyn/link-host` over HTTPS on the host itself. Every link ever sent keeps answering on the console address. A domain whose campaign mail already tracks clicks on `links.` through the provider cannot also be a sequence link domain.

## 2026-09-23 — A tracked sequence link is a short stored id, not a signed token

- **Decided by:** the account owner, 2026-09-23, in AGL-3297, after a recipient opted out of a founder sequence that read as bulk mail.
- **Scope:** policy
- **Evidence:** `libs/plugins/outreach/src/lib/runtime/click-link.ts` (`newOutreachLinkId`, `outreachStoredLink`, `outreachShortLinkUrl`) and `click-route.ts` (`createOutreachShortLinkRoute`); the top-level `outreachLinks` collection in `cloud/firebase-firestore.rules`, `erase.ts` and `personal-data-export.ts`; AGL-3297.

**The link in the body is `app.aglyn.com/api/outreach/l/<10 characters>`.**
The signed token it replaces put the destination in the URL so the redirect
needed no read, and cost ~350 characters that read as marketing in a
plain-text one-to-one email. One Firestore read per click is the cheaper cost.
The path stays under the plugin's `/api/outreach/` prefix so the platform's
plugin dispatcher, its release gate and the recipient-link exemption apply
unchanged; a bare `/l/` would need a console rewrite owned by no plugin.

**Old links keep working, and nothing new can redirect anywhere else.** The
signed `click` route still verifies and follows every token already sent. The
short route follows only a destination read from a document that the sending
runtime alone writes, for a URL in the sequence's own step, and clients can
neither read nor write the collection.

---

## 2026-09-23 — The List-Unsubscribe header is a per-sequence choice, off by default

- **Decided by:** the account owner, 2026-09-23, in AGL-3296.
- **Scope:** policy
- **Evidence:** `OutreachSequenceSettings.listUnsubscribe`, default `false`; `outreachListUnsubscribe` in `libs/plugins/outreach/src/lib/runtime/unsubscribe-link.ts`; the Sequences doc's Unsubscribe section; AGL-3296.

**A sequence is one-to-one mail, and the header makes mail clients present it
as a mailing list.** The Gmail/Yahoo one-click rule binds senders of 5,000 a
day. The footer — postal address and "reply no" — stays on every email, and
an email without it never leaves; the unsubscribe route keeps answering every
link already sent.

---

## 2026-09-22 — Sequences measure clicks only: every sequence email stays plain text, and the report says opens are not measured

- **Decided by:** the account owner, 2026-09-22, on being shown that a tracking pixel can only ride in an HTML part and that giving cold one-to-one email a multipart HTML body is the posture the plugin was built to avoid — "clicks only, keep every email plain text".
- **Scope:** policy
- **Evidence:** `libs/plugins/outreach/src/lib/engine/click-tracking.ts` and `model/sequence-report.ts` (the refusal and its wording); `OutreachSequenceSettings.trackClicks`, default `false`; `cloud/firebase-firestore.rules` → `outreachSequences/{id}/reports/{reportId}`; AGL-3239.

**What a marketing campaign gets for free, a sequence cannot get at all.** A
campaign goes through Resend, which rewrites the links and injects a pixel
into the HTML part before the message leaves; `email-events.ts` turns the
webhook into our own vocabulary. A sequence goes out through the rep's own
Gmail, as plain text, and Gmail reports nothing but the send.

**Clicks need no HTML; opens do.** Link rewriting works in a plain-text body,
so that is what ships: an opt-in per-sequence setting, off on every existing
sequence and on every new one, because a tracked link is visible in the body a
cold recipient reads. Open tracking ships in no form. Reopening it means
reopening the plain-text decision, not adding a setting.

**The report says so rather than showing a zero.** An open rate of 0% for a
channel that cannot measure opens is a fact about our sending code published
as a fact about the recipients — the same substitution `campaign-report.ts`
refuses for an unrecorded denominator. `outreachSequenceReport` always carries
the `opens-not-measured` caveat and offers no open figure to misread.

**Scanner clicks are counted apart.** Every corporate mailbox now opens the
links in an incoming email before the recipient sees it, and on cold B2B mail
those fetches outnumber the human ones. Counting them is how a sequence
reports a 60% click rate on an email nobody read, so they are held in
`stats.machineClicks`, kept out of the rate, and shown beside it — the
cold-email equivalent of the Apple MPP caveat already recorded about campaign
opens.

---

## 2026-09-21 — Starter's guided AI assistant opens: the 750-credit band had no door to spend it through

- **Decided by:** the account owner, 2026-09-21, on being shown that Starter was the only row on the ladder sold an AI band with both AI feature flags off — "Fix this: *Starter now buys 750 credits it can't spend*".
- **Scope:** packaging
- **Evidence:** `PLAN_ENTITLEMENTS.starter.features.aiAssist` (false → true) in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `assist-credits.spec.ts`, `plan-entitlements.spec.ts` and `apps/console/specs/tier-margin-floor.spec.ts`, each of which pinned the flag false with the superseded reasoning; `apps/console/specs/published-pricing-table-parity.spec.ts` "AI assist" first ✓ column 2 → 1, re-transcribed from the republish; `tools/marketing/pricing-copy/tables.json` regenerated; `/pricing` republished to version `5F_18IZmi9` of screen `v0clP6xQl-`; AGL-3207.

**No charged price moves, and no cost moves either.** Starter stays $25
monthly and $16 annual. `tier-margin-floor.spec.ts` already prices this tier's
assist term at 100% burn of the 750 credits — 75¢/mo — so the modeled cost is
unchanged: a door does not widen a band, it makes spend that was already
counted reachable.

**What was wrong.** The 2026-09-20 decision above gave Starter a band and a
rate. It did not give the tier anything to spend the band on. Across the
ladder every other row has a door: Free carries `aiGenerative`, the generative
door its AGL-2925 taste exists for; Pro through Agency carry `aiAssist`, the
guided rung; Enterprise carries both. Starter carried neither, so its 750
credits were reachable only by buying the $9 AI add-on — which was also the
only thing that made them usable. "No plan bands at zero any more" was true of
the number and false of the capability.

The comment that shipped it said `aiAssist` stays false "exactly as on Free".
That is where the reasoning slipped: on Free the band **is** spendable. The
sentence described a shape the tier did not have.

**Why the guided rung and not the generative door.** Opening `aiGenerative`
would have handed the FIRST paid rung a door that Pro through Agency have to
buy, inverting the ladder upward. Opening `aiAssist` puts Starter in the shape
every paid rung above it already has: the included band funds the assistant,
and generation is the add-on.

**Deliberately not changed.** Free keeps `aiGenerative: true` and Starter does
not get it, so a Free workspace can still generate where a paying Starter
cannot. That is the AGL-2925 acquisition taste, a standing decision, and a
different question from this one — recorded here so the next reader can see it
was considered rather than missed.

## 2026-09-20 — Starter includes 750 AI assist credits, sold past at $3.00/1k: a paid plan was including fewer than the free one

- **Decided by:** the account owner, 2026-09-20, reading the live `/pricing` comparison table and seeing the "AI credits / mo" row read `300 / mo` for Free and `—` for Starter; set the figure himself at "at least 750 or something cheap for us". The rate beside it was not a second decision but the rule: a finite band with no rate is silently free past the band.
- **Scope:** pricing
- **Evidence:** `PLAN_ENTITLEMENTS.starter.assistCreditsPerMonth` (0 → 750) and `PLAN_PRICING.starter.extraAssistCreditsUsdPer1k` (null → 3) in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `AI_ADDON_STARTER_ASSIST_RATE_USD_PER_1K` and the `plan === 'starter'` branch of `resolveAssistOverageRateUsdPer1k` in `libs/aglyn/src/lib/app-utils/assist-credits.ts`, both deleted; `plan-entitlements.spec.ts` (the band/rate pair rule, AGL-2653), `assist-credits.spec.ts`, `apps/console/specs/tier-margin-floor.spec.ts` (Starter's modeled cost $10.34 → $11.09 against $15.51 net of Stripe on the annual price, margin at 100% of every band 32.3% → 27.6%, still the widest rung), `apps/console/specs/published-pricing-table-parity.spec.ts` (two rows pinned APART pending the republish); `tools/marketing/pricing-copy/tables.json` regenerated; AGL-3203.

**No charged price moves.** Starter stays $25 monthly and $16 annual, and no
Stripe object changes hands. What moves is what the subscription INCLUDES.

**The defect was visible in the published column.** Free carries the AGL-2925
taste of 300 credits. Starter banded at 0, deliberately — the reasoning of
AGL-2896 was that Starter was not sold generative building, so the AI add-on
was what gave it a band, and a rate written beside a band of zero would
advertise a fee on a quantity the plan never sold. That reasoning was
self-consistent and it produced a comparison table in which the first paid
tier included strictly less of an axis than the free tier. On the one row a
visitor reads straight down a column, the page argued against the upgrade it
exists to sell.

**Two fields, because one of them alone is a known defect.** A positive,
finite band with no rate beside it is usage past a bound that bills nothing —
the silent free overage `plan-entitlements.spec.ts` forbids on every other
plan, and the shape AGL-2653 was filed about. So the band and the rate moved
in the same commit. $3.00 is Pro's figure, JOINED rather than stepped above:
the retail ladder descends with the tier ($3.00 → $2.75 → $2.50 → $2.25 →
$2.00, the last at the `ASSIST_CREDIT_MIN_MARGIN_PCT` floor of cost x2), and
Starter is the rung below Pro rather than a new one over it.

**A constant collapsed.** `AI_ADDON_STARTER_ASSIST_RATE_USD_PER_1K` existed
only because the rate could not be written onto a plan row that sold no band;
it was held off-row and read through `resolveAssistOverageRateUsdPer1k`.
With the band on the row that reason is gone, the resolver's Starter branch
became unreachable, and the function is now a single read of
`resolvePlanPricing`. That is also the fix for the shape of AGL-3014, where
the rate living in two places let the card quote $0.00 on an org that was
really being invoiced: there is now one place the rate is written.

**What it costs.** 750 credits is $0.75 a month of provider spend at
`ASSIST_CREDIT_COST_USD`. Starter was the widest rung on the ladder and
remains it. No tier goes under water on either interval.

**Consequences worth stating.** A bare Starter now sells overage, so its
billing page carries the stop switch and the dollar ceiling like every paid
tier; `assistBandRefuses` is false for it; and Starter with the AI add-on
bands at 4,750 rather than 4,000. No plan row bands at zero any more, so the
"this org sells no band" path is reached only by a per-org override.

⛔ **The page has not caught up.** `/pricing` still shows `—` in both Starter
cells. The two parity rows are pinned apart with the gap named, in the
direction the campaign-email row of 2026-09-07 established; the band gap
favors the customer, the rate gap does not, which is why the republish is
owed. The Figma frames are declared stale in `build-pricing-tables.mts`.

## 2026-09-20 — The extra site rises to $20 on every tier, Starter included: the $8 add-on undercut every rung of the ladder

- **Decided by:** the account owner, 2026-09-20, shown that with extra sites at $8 and no cap a plan plus extras undercuts every higher plan; offered a uniform $16 (holds on annual prices only) and a per-plan cap on extras (a product change) as the alternatives, chose a uniform $20.
- **Scope:** pricing
- **Evidence:** `PLAN_PRICING[*].extraHostMonthlyUsd` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; Stripe live prices `aglyn_{starter,pro,business,scale,advanced,agency}_extra_host` ($20/mo) and `_yearly` ($240/yr), minted 2026-09-20 with the lookup keys transferred from the $10/$8 prices; `tools/scripts/setup-stripe.mjs`; AGL-3198.

**Six charged rates move, to one number.** The entry below this one, from the
same morning, moved Business from $5 to $8 so that no tier charged less for
an extra site than a tier granting less per host. The per-site cost calculator
built the same day (AGL-2968) then computed what a buyer would actually pay
and showed the other half of the problem: an extra site at $8, with no cap on
how many a plan may add, is cheaper than every step of the base ladder, which
costs $8.57 to $16 per included site on annual prices and $12 to $22 on
monthly. Ten Business sites plus fifteen extras came to $219 against
Advanced's $299; plus ninety extras, $819 against Agency's $1,049; and
Starter's $10 extra undercut Pro the same way. On site count alone no plan was
worth upgrading to, and a truthful cost sheet on the marketing site would have
said so. At $20 no plan plus extras undercuts the next plan on either
interval: Business plus five is $239 against Scale's $249 monthly, Advanced
plus seventy-five is $1,799 against Agency's $1,299. Extras remain the way to
add a few sites; the next plan is how to add many. Live Stripe held no
subscription with an extra site, so no stored price changes hands. The Drive
Pricing Decision Log entry of the same date carries the arithmetic and the
alternatives; the `/pricing` and `/duda` republishes and the parity spec
carry the cells.

## 2026-09-20 — The Business extra site rises from $5 to $8: $10 on Starter, $8 on every tier above it

- **Decided by:** the account owner, 2026-09-20, asked directly why Business charged $5 for an extra site while every tier above Starter charges $8; offered "keep $5 as a deliberate growth-tier price" as the alternative, chose $8.
- **Scope:** pricing
- **Evidence:** `PLAN_PRICING.business.extraHostMonthlyUsd` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; Stripe live prices `aglyn_business_extra_host` ($8/mo) and `aglyn_business_extra_host_yearly` ($96/yr), minted 2026-09-20 with the lookup keys transferred from the $5/$60 prices; `tools/scripts/setup-stripe.mjs`; AGL-3195.

**One charged rate moves.** The 2026-09-07 entry below flattened the
extra-site ladder to $8 above Starter on one principle — an extra host grants
that tier's per-host storage and form bands, so a tier granting more per host
must not charge less for one — and left Business at $5 as "the smallest bands
of the four". That justified not charging more than $8; it never justified
charging less than Pro. Business grants 20 GB and 8,000 submissions per host
against Pro's 10 GB and 1,000 at $8, so it was the one rung still charging
less for more, and at the Enterprise Pricing Guide's ~$3 per site infra
assumption the $5 line sat at a 40% line margin against the guide's own 50%
floor. Live Stripe held no Business subscription, so no stored price changes
hands. The Drive Pricing Decision Log entry of the same date carries the
arithmetic and the alternative; the `/pricing` republish and the parity
literals follow in the same pass (`docs/PRICING_SURFACES.md`).

---

## 2026-09-16 — The site admin bar is released to every site, on every plan

- **Decided by:** the account owner, 2026-09-16, as recorded in AGL-3041: the admin bar's rollout was never finished, and it is to be fully released and on by default.
- **Scope:** packaging
- **Evidence:** `RELEASE_FLAGS` in `libs/aglyn/src/lib/app-utils/release-flags.ts` (`release_edit_bar`, `defaultEnabled: true`) and `cloud/firebase-remoteconfig.template.json` (`"enabled":true`), held together by `release-flags-template.spec.ts`; production Remote Config template v11, which published only that parameter, with its `adminAudit` row; the bar checked on a production tenant site, where a signed-in editor got it and an anonymous visitor got nothing; the `release_edit_bar` entry dropped from `apps/console/constants/docs-release-flags.ts` and the rolling-out disclosures taken down from the two pages it watched; the mint gate scoped to the site being minted for (AGL-3062); AGL-3041.

**No price, band or entitlement moves.** The bar is on for every site on every plan,
Free included. The count of today's views of the page on it stays behind
`screenAnalytics`, which is Pro+. `release_edit_bar` stays the kill switch: turned off
for the platform, or for one organization by a staff override, the bar disappears and
every outstanding edit token stops working.

---

## 2026-09-15 — An AI credit carries a markup: the catalog's billed rate and the provider's rate are two figures, and cost is measured at the provider's

- **Decided by:** the account owner on 2026-09-15 (AGL-3015). Asked whether to correct the balanced tier's catalog rate down to the vendor's published list, they kept the higher figure and named it deliberate: the platform is upcharging on AI, and the answer to cost is to spend fewer tokens rather than to charge less for them.
- **Scope:** pricing, packaging, policy
- **Evidence:** `AiCatalogRates`, `aiRatesAtList`, `aiProviderRatesForModel`, `aiBilledRatesForModel`, `estimateAiProviderCostUsd` and `estimateAiBilledUsd` in `libs/plugins/ai/src/lib/providers/catalog.ts`; `ASSIST_PROVIDER_COST_FIELD` and `assistProviderCostUsd` in `libs/aglyn/src/lib/app-utils/assist-credits.ts`; the second increment in `writeSignalAndRollup` (`libs/plugins/ai/src/lib/usage/assist-usage.ts`); the readers switched in `usage/staff-org-ai.ts`, `usage/assist-signal-mining.ts`, `server/ai-admin-orgs-spend.ts`, `apps/console/app/api/_lib/org-cogs.ts`, `apps/console/app/api/admin/margin-utilization/route.ts` and the COGS line of `apps/console/app/api/billing/report-usage/route.ts`; `libs/plugins/ai/src/lib/providers/billed-rate-is-not-provider-cost.spec.ts`; AGL-3015, AGL-3011, AGL-2937.

**No locked price moves.** No price, band, credit rate or overage figure
changes, and no customer is charged differently. What changes is which figure
the platform's own cost and margin surfaces read.

**What was wrong.** One rate table answered two questions. The balanced tier —
which serves most requests — is billed above what the vendor charges, and that
markup was being read as though it were spend. Everything reasoning about real
money was therefore computed from a price nobody pays: the staff cost meters,
the discount guardrail's cost of goods, the fleet margin page, and the overage
exposure figures AGL-3011 is sized against.

**What a credit is now, stated once.** A credit is **$0.001 of BILLED spend**,
not of provider spend. Every band, ceiling, cap, overage rate and invoice line
keeps that reading and is unchanged. What a credit COSTS us is at or below a
tenth of a cent, and on the balanced tier it is two thirds of one. The rule
retired by this entry is the framing in the 2026-09-14 add-on entry and the
Free-taste entry above it, where a credit was described as a tenth of a cent of
provider spend; those entries stand as written and their cost figures are read
as upper bounds.

**Consequences worth stating plainly:**

* `ASSIST_CREDIT_MIN_MARGIN_PCT` is unchanged at 50%, and every retail rate on
  the ladder still clears it — by **more** than before, never less. The cost
  side of `assistCreditRateMarginPct` is the billed rate, which is at or above
  what we pay, so the figure it reports is a **lower bound** on the realized
  line margin. A rate that clears the floor there clears it on every model mix.
* The staff margin card was comparing a billed-rate spend figure against a
  billed-rate revenue figure, so a workspace that drew exactly its band read as
  **exactly break-even** whatever its tokens cost. On the balanced tier that
  same month now reads about **33% margin** on the plan's assist share.
* AGL-3011's exposure arithmetic was conservative rather than wrong: it put $50
  of retail overage at $16.67–$25 of provider cost, and the true figure is
  lower. Its guards stand; they are simply not as tight as they looked.
* Periods closed before this shipped carry only the billed figure and answer
  with it, which **over-states** what we paid rather than hiding it.

## 2026-09-15 — Manual AI model picks by plan, the org-wide model restriction, and who may set AI allotments are confirmed as built

- **Decided by:** the account owner on 2026-09-15. Asked in the engineering session to confirm or change the defaults AGL-2942 had chosen, they confirmed all three as built.
- **Scope:** packaging
- **Evidence:** `AI_PLAN_MODEL_TIERS` and `AI_MODEL_RESTRICTION_PLANS` in `libs/plugins/ai/src/lib/providers/model-choice.ts`; the write rules in `libs/plugins/ai/src/lib/server/ai-allotments.ts`; merged in `c62c9c574`, with follow-ups `db4517be3`, `ef6f789a4`, `26c0b981f` and `6da9fe350`; `match /aiAllotments/{subject}` in `cloud/firebase-firestore.rules`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2942.

**No locked price moves.** No price, band, credit rate or overage figure changes.

1. **Manual model picks:**
   - Free runs on Auto only.
   - Starter, Pro and Business may pick the fast and balanced tiers.
   - Scale, Advanced, Agency and Enterprise add the deep tier.

   Auto, the routing table's choice, stays the default on every plan. A plan limits only a manual pick.
2. **Org-wide model restriction:** Agency and Enterprise only. Clearing a restriction is always allowed.
3. **Allotment writes:**
   - `billing.manage` sets a member's allotment, a site's allotment and the org-wide restriction.
   - A site's admin collaborator may also set another collaborator's allotment on that site, but never their own.
   - Allotments sit inside the org's band and never grant credits beyond it.

---

## 2026-09-14 — Outreach is on no plan: `features.outreach` is false on every tier, Enterprise included, until packaging is decided

- **Decided by:** the scope of AGL-2974, filed in the account owner's Linear workspace on 2026-09-14: the Outreach entitlement is false on every plan including Enterprise, because which plans carry sequences and connected mailboxes, and at what caps, is an owner decision that has not been made. That decision is AGL-2976, still open. This entry records that no packaging is decided; it is not a packaging decision.
- **Scope:** packaging
- **Evidence:** `features.outreach: false` on all eight rows of `PLAN_ENTITLEMENTS` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `OrgFeatureFlags.outreach` in `libs/aglyn/src/lib/foundation/definitions/org-billing.types.ts`; `orgCarriesOutreach` in `cloud/firebase-firestore.rules`, which reads only the per-org `entitlements.features.outreach` override and is held to the plan table by `libs/aglyn/src/lib/foundation/definitions/outreach-rules-drift.spec.ts`; the `outreach` row of `docs/feature-matrix.md` and its Drive copy; AGL-2974, AGL-2976.

**No price moves and no plan gains anything.** A workspace reaches Outreach
only through a per-organization entitlement override, and the release flag
`release_outreach` ships off besides. There is no `/pricing` row, no Stripe
price and no add-on line for it. When packaging is decided, the plan rows, the
Firestore rules' entitlement helper (which then needs a plan list) and the
drift spec move together, under a new entry here.

The feature was renamed **Sequences** on 2026-09-19 (AGL-3199), before any
customer saw it. The entitlement key, the release flag and the plan rows
above are unchanged; only what a reader sees moved.

Packaging was decided on 2026-09-29: Sequences is not sold, and stays
internal to Aglyn's own organization and available to self-hosted installs —
see that entry above (AGL-3409).

---

## 2026-09-14 — The Free AI taste: 300 credits a month behind a hard wall, per account, shipped with its abuse precautions

- **Decided by:** the account owner on 2026-09-14 (AGL-2895), as the one addition to the add-on decision below: Free gets a taste of AI generation only together with the precautions that stop it multiplying, which is AGL-2925.
- **Scope:** packaging
- **Evidence:** `FREE_AI_TASTE_CREDITS_PER_MONTH`, `PLAN_ENTITLEMENTS.free.assistCreditsPerMonth` and `PLAN_ENTITLEMENTS.free.features.aiGenerative` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `PLAN_PRICING.free.extraAssistCreditsUsdPer1k` unchanged at `null`, so `assistBandRefuses` makes the band a wall; the account, daily-request, refusal and platform rungs in `libs/tenant/data/admin/src/lib/server/assist-free-taste.ts`, decided inside `reserveAssistMessage`'s transaction; the per-address window and the account-age rung in `ai-abuse-guards.ts`; `apps/console/specs/tier-margin-floor.spec.ts` (the taste costs ≤ $0.30 a month per Free workspace), `plan-entitlements.spec.ts`, `assist-credits.spec.ts`, `assist-usage.spec.ts`, `ai-gate.spec.ts`; the chain in `docs/RATE_LIMITING.md`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2925, AGL-2895, AGL-2265.

**No locked price moves.** Free's `assistCreditsPerMonth` goes from 0 to 300
and `features.aiGenerative` from off to on; nothing else on the Free row and
nothing on any paid row changes. The band is a WALL: no rate, no overage, no
switch, no invoice, ever.

**Why 300, and why per account.** The taste exists so the AI landing pages can
say "generate your first page free". Three hundred credits is one or two
generated sections, and costs at most $0.30 of provider spend a month per Free
workspace. It is the one AI band with no invoice behind it, so it is metered a
second time, per **account** — the workspace owner's, read off `ownerUid` ∪
`createdByUid` exactly as the free-workspace ceiling (AGL-2265) counts — so the
three free workspaces one person may hold share one allowance rather than
tripling it. A member invited to someone else's free workspace draws on that
workspace's band and its owner's allowance, never their own account.

**The precautions that ship with it**, each one a rung that can go red on its
own: a verified email and a minimum account age (`AI_FREE_MIN_ACCOUNT_AGE_HOURS`,
default 24 then, 0 — off — since 2026-10-06 (AGL-3591), read off the Auth record's creation time and never the token); a
per-address window of 60 / min on every AI door beside the per-uid 20 / min; a
per-account daily cap of `AI_FREE_DAILY_REQUESTS` (default 30); a pause for the
day after three `refusal` stops, with a refusal drawing no credits; a
platform-wide ceiling on one UTC day of free-tier spend
(`AI_FREE_DAILY_PLATFORM_CEILING_USD`, default $25 — staff mailed at 80%, free
generation refused at 100%, paid workspaces untouched); an acceptable-use block
in every generation prompt; and the `ai-generate` lockdown key as the manual
stop. The chain in front of all of it — edge challenge, signups lock, workspace
creation limits — is written down in `docs/RATE_LIMITING.md`.

**What does not move.** `aiAssist` stays off on Free: the guided rung of the
console assistant stays Pro and up, and Free keeps the docs-grounded chat it
had. The `/pricing` compare grid does not carry the credits row yet; the tables
generator emits it and declares it expected-absent until AGL-2900 publishes it.

---

## 2026-09-14 — The Aglyn AI add-on: a flat per-workspace line that unlocks generative building and widens the assist band

- **Decided by:** the account owner on 2026-09-14 (AGL-2895), confirming the recommendation the engineering session recorded the same day — one paid add-on, flat per workspace, one credit pool, the figures below — with one addition: the Free taste ships only together with abuse precautions (AGL-2925). The twelve live Stripe prices were minted on 2026-09-14 (AGL-2897); the pricing page card follows under AGL-2900.
- **Scope:** pricing
- **Evidence:** `PLAN_PRICING[*].aiAddonMonthlyUsd`, `AI_ADDON_CREDITS_PER_MONTH`, `AI_ADDON_STARTER_ASSIST_RATE_USD_PER_1K` and `features.aiGenerative` on every `PLAN_ENTITLEMENTS` row in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `seatAddons.aiAddon` folded by `resolveOrgEntitlements` and billed by `orgListPriceMonthlyUsd`; `resolveAssistOverageRateUsdPer1k` in `libs/aglyn/src/lib/app-utils/assist-credits.ts`, read by the gate, the invoice and the refusal sentence; the `aiAddon` kind in `apps/console/utils/server/billing-addons.ts` (`STRIPE_PRICE_{PLAN}_AI_ADDON[_YEARLY]`); `apps/console/specs/tier-margin-floor.spec.ts` (every tier non-negative with the add-on band at 100% and its revenue counted; each band ≤ 50% of its price), `plan-entitlements.spec.ts`, `assist-credits.spec.ts`, `billing-addon-plan-coverage.spec.ts`; benchmarks — Zylo's 2025 SaaS pricing survey (an AI tier or add-on carries a 20–37% uplift on the base plan), aissist.io's AI add-on pricing benchmark, and the credit-priced AI add-ons of Framer, Webflow and HubSpot; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2896, AGL-2895, AGL-2897, AGL-2900.

**No locked price moves; a new add-on line, its figures confirmed by the owner
on AGL-2895.** Every base price, every band and every
overage rate in `PLAN_PRICING` and `PLAN_ENTITLEMENTS` is where the 2026-08-18
lock and its later entries put it. What is added is one line and one flag.

| | Starter | Pro | Business | Scale | Advanced | Agency |
|---|---|---|---|---|---|---|
| Aglyn AI, per workspace per month | $9 | $19 | $39 | $69 | $99 | $299 |
| share of the base price | 36% | 34% | 28% | 28% | 25% | 23% |
| credits added to the assist band | 4,000 | 9,000 | 19,000 | 34,000 | 49,000 | 149,000 |
| band cost at 100%, as a share of the add-on | 44% | 47% | 49% | 49% | 49% | 50% |

Free sells no add-on (`null`, band 0). Enterprise sells none either: it carries
`aiGenerative` in the agreement and its fallback band is 298,000 credits,
Agency × 2, the 2026-09-07 rule for every Enterprise fallback. Annual is ×12
with no discount, as every add-on is.

**What it buys.** `features.aiGenerative` — generative building and automation,
which no self-serve tier includes — and the band above added to the plan's
`assistCreditsPerMonth`. One pool and one meter: the add-on widens the band the
assist meter already draws on, so the overage ladder, the hard-cap switch and
the usage panel see one number. It also switches `aiAssist` on, so on Starter
the add-on is the whole assistant. Starter with the add-on sells past its band
at $3.00 per 1,000 credits, Pro's rate, read through
`resolveAssistOverageRateUsdPer1k` rather than written onto the plan row; every
other tier keeps the rate it had.

**What does not move.** Free's `assistCreditsPerMonth` stays 0 until AGL-2925
lands: the confirmed Free taste is 300 credits a month behind a hard wall, per
account rather than per workspace, and it ships together with its abuse
precautions. The assist overage ladder is unchanged. `check-pricing-drift`'s
`LOCKED` pin has no place for an add-on ladder and is untouched; the Stripe
prices exist live since 2026-09-14 (AGL-2897) and the `/pricing` card lands
under AGL-2900, so the add-on capacity table declares the card expected-absent
until then.

---

## 2026-09-13 — `LEGAL_DOCUMENT_VERSION` moves to `v2`, reusing the pre-collapse label

- **Decided by:** the account owner. On 2026-09-11: Privacy Policy §3 names video hosting (Wistia, on the platform's own marketing site), and that change costs the clickwrap a version instead of folding into `v1`. On 2026-09-13: the Terms §4.1 plan-list correction rides the same version, so people re-accept once, and the label is `v2` rather than `v7`, chosen with the consequence below in view. Supersedes the 2026-08-24 entry below (`v1` until launch) now that acceptances are on record.
- **Scope:** legal
- **Evidence:** `LEGAL_DOCUMENT_VERSION` and `LEGAL_DOCUMENTS` in `apps/console/constants/legal-documents.ts`, with the 2026-09-13 entry in its docblock; `compareLegalDocumentVersions` and `evaluateLegalAcceptance` in `libs/tenant/data/admin/src/lib/server/legal-acceptance.ts`; `npm run check:legal-snapshots` against Drive `Acceptance-Snapshots/v2`; AGL-2844, AGL-2832.

Every account whose latest acceptance is `v1` sees the re-acceptance banner. The label `v2` was
used once before, by the pre-collapse ladder on 2026-08-13, and version order is numeric, so two
kinds of record are not asked again: an acceptance stored as `v2` before the collapse, which pins
the 2026-08-13 text but matches the current `v2` by id, and an acceptance stored as `v3`–`v6`,
which outranks `v2`. `v7` would have reached both; a later bump reaches them only at `v7` or
above. The hashes on those records still say which text was agreed to.

---

## 2026-09-11 — The CRM is paid-only: every section locks on Free, and the whole CRM opens from Starter

- **Decided by:** the account owner, 2026-09-11 — the CRM is for paying subscribers and no part of it is on Free, one gate in place of a view-only Leads mode; beta.118 held until it ships. Supersedes the 2026-09-10 entry below (Free opens on Leads, view-only), which never shipped, and the 2026-09-05 line that Free keeps the contacts list.
- **Scope:** pricing
- **Evidence:** `featureFlag: 'crm'` on the CRM console extension in `libs/plugins/crm/src/lib/plugin.ts`, composed into every section's lock by `resolveHubSections` in `apps/console/utils/plugin-hub-sections.ts` and drawn beside the shell's upgrade notice by `apps/console/components/plugin-hub-rail.component.tsx` (`libs/plugins/crm/src/lib/plugin.spec.ts`, `apps/console/specs/plugin-hub-sections.spec.ts`); every `crm/*` route refusing 403 `plan_required` / `crm` after authorization through `libs/plugins/crm/src/lib/server/suite-gate.ts`, with capture, `crm/erase-person` and the contacts and leads files exempt — since AGL-3552 the `crm.contacts` / `crm.leads` exports of `/api/transfer/export`, which ask no plan (`company-delete.spec.ts`, `contact-email-history.spec.ts`, `org-activity.spec.ts`, `recipe-routes.spec.ts`, `libs/plugins/crm/src/lib/transfer/records.spec.ts`, `apps/console/specs/transfer-routes.spec.ts`); `contacts` joining the CRM resources of `/v1` in `libs/plugins/crm/src/lib/declarations.console-server.ts` (`api-v1-crm-resources.spec.ts`); client creates and updates of a lead, a contact and a segment asking `orgCarriesCrmSuite` in `cloud/firebase-firestore.rules` (`cloud/rules-tests/firestore-rules.test.mjs`, `crm-suite-rules-drift.spec.ts`); Settings → Privacy exporting contacts and leads and filing an erasure by address on every plan (`apps/console/components/settings/org-privacy-card.component.tsx`, `org-privacy-card.spec.tsx`, `libs/plugins/crm/src/lib/server/erase-person.spec.ts`); `tools/e2e/crm-free-plan.e2e.mjs`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2851, AGL-2839. Since AGL-3555 every CRM transfer resource declares `featureFlag: "crm"` in `plugins.config.json` (only the `crm.contacts` / `crm.leads` exports exempt, `featureFlagExempt`), and its `planGate` (`libs/plugins/crm/src/lib/transfer/register.ts`) answers with `suite-gate.ts`'s own refusal on every `/api/transfer/*` route that names it — fields, export, upload, analyze, plan, apply, status, undo — asked by the gate in `apps/console/utils/server/transfer-gate.ts` after authorization, staff included; a lookup into a CRM resource and a workspace package's CRM email templates are refused or left out alike, and the launcher's `can` and Settings → Import & export offer no CRM button on Free but those two exports (`transferPlanRefusal` in `libs/aglyn/src/lib/plugin-manager/plugin-transfer-resources.ts`; `apps/console/specs/transfer-routes.spec.ts`, `transfer-package-routes.spec.ts`, `transfer-launcher.spec.tsx`, `org-data-transfer-card-plan.spec.tsx`, `libs/plugins/crm/src/lib/transfer/records.spec.ts`).

**No price, band or cap moves.** What moves is what a Free workspace reaches: no part of the
CRM. On Free every CRM section — Leads, Contacts, Companies, Deals, Tasks, Reports, Fields and
Settings — is drawn locked beside the upgrade notice, a bare `/crm` shows that notice, and every
CRM read and write is refused in the console, its routes, `/v1` and client writes
(`plan_required`, code `crm`), staff included. Starter and above with a live subscription get
the whole CRM. Capture is unchanged and does not depend on the plan. Exporting everyone a
workspace holds and erasing a person stay on every plan, outside the CRM, in Settings → Privacy.
Free's hard 100-record band still caps capture; the records overage ladder, the one-to-one email
caps (Free 0) and `release_crm` on for every workspace are unchanged.

---

## 2026-09-10 — On Free, the CRM opens on Leads, read-only; Contacts join the suite from Starter

- **Decided by:** the account owner, 2026-09-10, answering AGL-2790 — on a plan without the CRM suite the people a site captures are leads to read rather than contacts to edit; asked to choose, Leads view-only with Contacts locked, and beta.118 held until it ships. Supersedes the 2026-09-05 line that Free keeps the contacts list.
- **Scope:** pricing
- **Evidence:** `CRM_CONSOLE_SECTIONS` in `libs/plugins/crm/src/lib/components/crm-console-sections.ts` (Contacts declares `featureFlag: 'crm'`, Leads none) with the rail-by-plan cases in `apps/console/specs/plugin-hub-sections.spec.ts`; the read-only Leads section, lead page, bulk bar and activity log in `leads-section.tsx`, `lead-properties-card.tsx`, `lead-detail-page.tsx`, `leads-bulk-bar.tsx` and `record-activity-card.tsx`, with their specs; `crm/contact-update` refusing every field in `libs/plugins/crm/src/lib/server/contact-update.ts` (`contact-update.spec.ts`) and `/v1/contacts` creates, updates and merges in `libs/plugins/crm/src/lib/server/api-v1/contacts.ts` (`api-v1-contact-crm-fields.spec.ts`, `api-v1-contact-merge.spec.ts`); the leads block of `cloud/firebase-firestore.rules`, where create, update and delete ask for the suite (`cloud/rules-tests/firestore-rules.test.mjs`); `submissionFilesLead` in `libs/aglyn/src/lib/app-utils/form-lead-routing.ts` (`apps/tenant/specs/form-submit-free-plan-leads.spec.ts`); `tools/e2e/crm-free-plan.e2e.mjs`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2790.

**No price, band or cap moves.** What moves is what a Free workspace reaches in the CRM.
Leads is the one section it opens: the list, a lead's page, export and erasure, and no
edit of any kind. Contacts, Companies, Deals, Tasks, Reports, Fields and Settings are
locked, and every contact edit and every lead write is refused by the routes and the
rules. Every live form on a plan without the suite is a lead surface, asked at capture
time of the org's effective plan, so what a Free site captures lands where Free can see
it; paid plans keep per-form lead routing. Free's hard 100-record band, the records
overage, the one-to-one email caps, and export and erasure on every plan are unchanged.

---

## 2026-09-10 — The CRM opens to every workspace, and its release flag is renamed `release_crm`

- **Decided by:** the account owner, 2026-09-10 — release the CRM in this promotion, and name its flag for the whole hub rather than its first section. Lifts the 2026-09-07 hold on the flag; AGL-2680, the precondition this log attached to the flip, was settled 2026-09-08.
- **Scope:** pricing
- **Evidence:** `RELEASE_FLAGS` in `libs/aglyn/src/lib/app-utils/release-flags.ts` (`release_crm`, `defaultEnabled: true`) and `cloud/firebase-remoteconfig.template.json` (`"enabled":true`), held together by `release-flags-template.spec.ts`; the Remote Config template published at the promotion (`release_crm` on, `release_contacts` removed); the `release_contacts` entry dropped from `apps/console/constants/docs-release-flags.ts` and the rolling-out disclosures taken down from the six pages it watched, as `docs-release-flags.spec.ts` requires of a flag that is on; production read at the flip — 12 organizations, no September rollup past its records band, `contactsOverageWithheldUsd` 0 on every one; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2772.

**No price, band or cap moves.** The records overage `report-usage` withheld while the
flag was off now reaches the invoice of any paid organization past its band — none is,
so the flip bills nothing today. The daily digest, task reminders and inbound filing
now send for organizations whose plan carries the suite, and a non-staff member can
export. A staff override can still hold one organization off, and that organization's
overage stays withheld. Earlier entries keep the name `release_contacts`, the flag's
name when they were written.

---

## 2026-09-09 — The bandwidth conversion is re-paired with the re-pegged rate: a GB is 1,035 page views, not 1,748

- **Decided by:** the account owner, 2026-09-09, on the standing instruction that neither a monthly nor an annual plan may put the platform under water at any utilization. Re-pair the two constants; do not touch a price or a band.
- **Scope:** pricing
- **Evidence:** `ESTIMATED_PAGE_TRANSFER_BYTES` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` `600 * 1024` → **`1012.8 * 1024`**, the same basis `METERED_UNIT_RATES_USD.perPageView` and `ORG_COGS_UNIT_RATES_USD.perPageView` are calibrated against and the same `pricedForKb` recorded in `tools/tenant-page-budget.json`; a new pairing comparison in `tools/scripts/lib/page-view-rate-calibration.mjs` (`conversionMispriced`) reported by `npm run check:page-view-rate`, with forced reds in both directions and a positive control in `page-view-rate-calibration.test.mjs`; margins re-pinned in `apps/console/specs/tier-margin-floor.spec.ts` (53/53) and the unpaired ladder pinned there as a mutation; `check:page-view-rate`, `check:pricing-drift` and `check:pricing-tables` green; no `PLAN_PRICING` and no `PLAN_ENTITLEMENTS` value moved; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2712.

**No charged price moves and no band moves.** What moves is the number of page
views a gigabyte of included bandwidth converts to, and the customer-facing
consequence is stated plainly below.

**The defect.** `perPageView` is what a page view costs and
`ESTIMATED_PAGE_TRANSFER_BYTES` is what the same page view weighs. They are one
physical measurement in two units, and a `bandwidthGb` band is priced by
neither alone but by their quotient — `(1 GB ÷ bytes) × dollars`, the cost of a
gigabyte. A heavier page costs more per view and buys fewer views per gigabyte;
the two are supposed to cancel. The re-peg earlier the same day moved only the
first, so the page's weight was counted twice:

| | cost of 1 GB of included bandwidth |
|---|---|
| 600 KB at $0.0001 — what the 2026-09-07 bands were sized against | $0.17476 |
| 600 KB at $0.00016153846 — the unpaired state | **$0.28231** (×1.615) |
| 1012.8 KB at $0.00016153846 — paired | **$0.16724** (×0.957) |

At $0.28231 every paid tier read negative at 100% of every band, at the annual
price net of Stripe: Starter -3.6%, Pro -34.1%, Business -19.8%, Scale -16.6%,
Advanced -11.1%, Agency -14.3%. That was a modeling error and not an economic
one — no page, price or band had changed — and it is why **no band was cut a
second time**. Cutting one would have taken allowance away from customers to
pay for a bug.

**The ladder, at 100% of every band, net of Stripe.** Annual and monthly, after
the pairing:

| Plan | Annual, before | Annual, after | Monthly, after |
|---|---|---|---|
| Starter | -3.6% | **+32.3%** | +54.6% |
| Pro | -34.1% | **+2.8%** | +30.9% |
| Business | -19.8% | **+1.7%** | +28.9% |
| Scale | -16.6% | **+2.0%** | +28.6% |
| Advanced | -11.1% | **+2.2%** | +25.9% |
| Agency | -14.3% | **+2.6%** | +20.7% |

At the 25% utilization the 2026-09-07 resize was argued on, the annual ladder
reads 73.2–80.8% and clears the 75% contribution floor at the per-site COGS
figure every production org actually carries. The floor is not a claim about
100% of every band at once: that is a ceiling, and the rule there is zero.

**100% is the worst case, and that was checked rather than assumed.** Past a
band every axis either bills above cost or refuses: page views, storage and
form submissions meter at cost × 1.3 on every paid plan; contacts, campaign
email, dataset storage, API requests and assist credits carry retail overage
rates above their modeled cost; workflow and action runs have no rate and are
walled before the run; seats and the one-to-one email cap are hard bands. The
bandwidth abuse ceiling does not open a hole — on a metered plan it flags and
escalates without degrading the render, and the traffic keeps billing. No
self-serve tier carries an `UNLIMITED` cost band; Enterprise's every band has
been a finite fallback since 2026-09-07.

**The customer-facing consequence, stated plainly.** The gigabyte bands are the
promise and none of them moved. What moved is the page-view allowance behind
them, which falls **40.75%** because each view is now accounted at 1012.8 KB
instead of 600 KB:

| | included page views, before | after |
|---|---|---|
| Free 2 GB | 3,495 | 2,071 |
| Starter 50 GB | 87,381 | 51,766 |
| Pro 125 GB | 218,453 | 129,415 |
| Business 185 GB | 323,311 | 191,535 |
| Scale 290 GB | 506,812 | 300,244 |
| Advanced 345 GB | 602,931 | 357,187 |
| Agency 1,540 GB | 2,691,345 | 1,594,399 |

**Yes, a customer can see less than before, and it is the correction rather
than a take-back.** A Pro site between 129,415 and 218,453 views a month now
begins paying the $0.21/1,000 pass-through where it previously did not. Before
this change the meter granted 1.69× the bandwidth the GB label sold: those
218,453 views of a 1012.8 KB page are about **211 GB** of real traffic against
a 125 GB label, because the band was divided by a page weight the platform
stopped serving months ago. The label was the promise, and the label
is now true. The same conversion runs the other way on the console meter and
the usage-alerts cron, so the same traffic renders as more gigabytes than it
did yesterday: the traffic did not change, the accounting figure did.
`apps/docs/.../billing-and-plans/bandwidth.md` carried the old figure as a
published billing convention and says all of this now.

The derived protections move with it, in views, and are unchanged in
gigabytes. Free's cap still engages at 1× its 2 GB band, which is 2,071 views
rather than 3,495. The abuse ceiling is still 3× the band — Starter 155,299
views, Agency 4,783,196 — and still floors at 100,000 views, which is now 96.6
GB rather than 57.2 GB and therefore a slightly larger give on Free.

**What stops it recurring.** `check:page-view-rate` now recovers a page weight
from each of the two constants and refuses them if they differ by more than a
tenth of a KB, printing the cost of a gigabyte both ways. It lives in that gate
rather than in a new one deliberately: that is the gate a re-peg has to turn
green, and a separate script is one more thing a rate change can ship without
running. Mutating either constant alone exits 1 with the two weights named.

---

## 2026-09-09 — The page-view rate is re-pegged to a 1012.8 KB page: $0.13 → $0.21 per 1,000

- **Decided by:** the account owner, 2026-09-09, asked whether the weight reduction had closed the gap or whether the re-peg held over from earlier the same day was now owed. Re-peg, and set the basis above the measured page so the next correction is downward.
- **Scope:** pricing
- **Evidence:** `METERED_UNIT_RATES_USD.perPageView` and `ORG_COGS_UNIT_RATES_USD.perPageView` both 0.0001 → **0.00016153846**; published `$0.13 / 1,000` → **`$0.21 / 1,000`**, regenerated into `tools/marketing/pricing-copy/tables.json`; `tools/tenant-page-budget.json` `wireCalibration` now `pricedForKb` 1012.8, `measuredKb` 976.1, `acceptedWeightRatio` 0.9638 against a 0.96376 actual (both re-measured hours later — see the amendment below); `npm run check:page-view-rate`, `check:pricing-drift` and `check:pricing-tables` green; the Sept-1 pin in `tools/scripts/check-pricing-drift.mjs` moved with the decision; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2711.

**A charged price moves.** This is a customer-facing increase on one metered
line: every 1,000 page views past a plan's included band bills $0.21 instead of
$0.13, a 61.5% rise on that line. It touches no plan price, no other meter and
no included band.

**Why now.** The standing 2026-08-30 rule was to reduce the page weight rather
than reprice the promise, and the entry above this one held the re-peg for
exactly that reason. The reduction has since landed and shipped in
v1.0.0-beta.103 — the route's eager first-paint JavaScript fell 410.4 → 255.3 KB
gzip — and a fresh measurement says the page is still far above the 627 KB the
rate was calibrated for. The condition that decision set is met, so the hold
expires with it.

**The measurement.** Taken 2026-09-09 against production, playwright-core
driving Chrome Beta 154 headless, a fresh browser context per run, no scroll,
settling until the network went quiet, counting first-party `encodedBodySize` as
served:

- **976.1 KB** on the recorded basis — document, script and images — stable to
  0.0 KB across three runs at 2560x1209 and two at 1280x720.
- A control run on the PREVIOUS build with the same instrument read
  979.7–1001.8 KB against the 1010.3 KB recorded from that build by a different
  instrument, so the instrument reproduces the recorded basis within ~3% and the
  drop is the page rather than the tooling.
- Split at first contentful paint, the same load is **122.6–158.2 KB up to FCP**
  and **1012.9 KB at settle** across 80 requests. The basis previously recorded
  as "first paint" is in fact the settle figure, and it is settle that the rate
  must price: every visitor pays it.
- The eager route chunks fell 410.4 → 255.3 KB gzip while the settle total
  barely moved, because much of the reduction was `next/dynamic` **deferral**
  rather than deletion. The bytes still arrive. That is the reason the peg is
  taken against settle and not against the route's own chunk total.

**Why the basis is 1012.8 KB and not 976.1.** The basis is set deliberately
ABOVE the measured page, so the meter prices 1012.8 KB against a page weighing
976.1 — a ratio of 0.9638. Charging under cost can only be corrected by charging
more, which is a price rise; charging slightly over can be corrected by charging
less, which is not. The headroom buys the room to move in the easy direction.
1012.8 KB is also the weight at which the published figure lands on a round
$0.21 per 1,000 at the unchanged per-KB cost the 2026-08-09 calibration fixed —
the cost model did not move, only the weight it is applied to.

**The gap is closed, and the guard now says so.** `check:page-view-rate` was
built to hold an under-priced rate at the size it was last reviewed at, and its
`acknowledgedShortfall` recorded a ratio of 1.62. That field is gone. Its
replacement, `acceptedWeightRatio`, is refused above 1: the state where the rate
prices less page than it serves cannot be re-entered by editing a number in a
JSON file, and a page that grows back into the headroom is red before it gets
there.

**Amended the same day: the page fell to 748.5 KB and the rate stayed.** Hours
after this decision the deferral work in AGL-2710 shipped and a re-measure on
the same instrument read **748.5 KB**, putting the 1012.8 KB basis 35% above the
page rather than 3.6% above it. The owner reviewed the new figure and kept
$0.21, on the reasoning recorded above — it is easy to charge less later and
hard to charge more — and on the observation that repricing twice in one day is
the churn measure-once-price-once exists to prevent. No rate moved and no band
moved; `measuredKb` is 748.5 and `acceptedWeightRatio` 0.7391 against a 0.739040
actual.

What the surplus costs is recorded rather than left to be rediscovered: at
748.5 KB the true cost is $0.000119378 per view, so the billed rate is 1.76x
true cost against a published claim of 1.30x. That is the argument for lowering
it once the page settles, and lowering is margin-neutral because
`ESTIMATED_PAGE_TRANSFER_BYTES` is the paired half (AGL-2712).

---

## 2026-09-09 — The page-view rate is re-measured at 1010.3 KB and deliberately not re-pegged

- **Decided by:** the account owner, 2026-09-09, asked whether to correct `perPageView` now that the measured page is 1.61x the weight it is priced for. Hold the price and reduce the weight instead, per the standing 2026-08-30 rule.
- **Scope:** pricing
- **Evidence:** re-measured on production v1.0.0-beta.101 — `aglyn.com/` at first paint is 1010.3 KB of first-party encoded bytes in a visible signed-in tab at 2560x1209, corroborated at 1006.1 KB in an anonymous context, cross-route RSC prefetch excluded; recorded in `tools/tenant-page-budget.json` with `measuredKb` 1010.3, `sourceGraphBytes` 1304783 and `acknowledgedShortfall` 1.62 against a 1.6113 actual; `npm run check:page-view-rate` green; `METERED_UNIT_RATES_USD.perPageView` and `ORG_COGS_UNIT_RATES_USD.perPageView` both still 0.0001 and `/pricing` still states $0.13 / 1,000; margins re-pinned in `apps/console/specs/tier-margin-floor.spec.ts`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2706.

**No charged price moves.** What moves is the record. The rate has been priced
for a 627 KB page since it was calibrated; the page is 1010.3 KB, so the meter
runs at roughly -19% margin against the published $0.13 / 1,000.

The re-peg was computed and held: cost $0.000161, published $0.2093 / 1,000.
Shipping it now would be a customer-facing price change that a successful page-weight
reduction — in progress — would immediately have to walk back. Re-peg only if that
reduction lands and the page is still over 627 KB, and then measure once and price once.

Two findings worth carrying forward:

- **Composition changed more than size.** The old basis was 1054.3 KB with 792.4 KB
  of JavaScript; it is now ~1010 KB with ~958 KB of JavaScript. The rate is exposed
  to our own bundle, not to customer content.
- **Cross-route prefetch must not be counted.** A scrolled reading came to 1928.7 KB,
  of which ~919 KB was Next.js prefetching other routes as the footer's links entered
  the viewport. Those routes bill as their own page views, so counting them here would
  charge for the same bytes twice. The 1338.9 KB "scrolled" figure recorded on
  2026-08-30 most likely carries the same inflation.

## 2026-09-08 — Campaign email begins at Pro; Starter's band stays 0, and the sending-domain entitlements stay with it

- **Decided by:** the account owner, 2026-09-08, asked whether to restore Starter's 500-send band — removed on 2026-08-31 by three commits carrying no Linear id and no entry here — or to ratify the removal. Ratify it, with the revisit condition recorded beside it.
- **Scope:** packaging
- **Evidence:** `PLAN_ENTITLEMENTS.starter.emailSendsPerMonth = 0` and `PLAN_PRICING.starter.extraEmailSendsUsdPer1k = null` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`, set by `55f728b50` and `1eb666afb`; `features.customSendingDomain` / `features.dedicatedSendingDomain` from Pro, set by `4c06a5a55`; per-tier refusal proven in `libs/plugins/marketing/src/lib/server/campaign-send.spec.ts` (38/38); `npm run check:pricing-tables` reconciliation clean; the live `/pricing` compare row read back from the published nodes of screen version `f5K2cG9xXE`; Stripe live `price_1TuaFuDYHP4psn7hXw4sxU1w` / `price_1TuaFvDYHP4psn7hAQ4q3Gcy` unchanged at $25 and $192; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2679, and AGL-2680 for the question this leaves open.

**No charged price moves, and no entitlement moves.** What moves is the record.
Starter's campaign band has been 0 since 2026-08-31; until today nothing said
who decided that.

| | Locked 2026-08-18 | In force |
|---|---|---|
| Starter campaign emails / mo | 500 | **0** |
| Starter email overage, per 1,000 | $2.50 | **—** (no rate can price a zero band) |
| `customSendingDomain` | Agency and above, via `whiteLabel` | **Pro** |
| `dedicatedSendingDomain` | Pro | Pro |

### Why the removal is ratified rather than reversed

Starter carries no custom sending domain, so its campaign mail would leave on
the platform's shared pool under `p=reject`. The 2026-08-30 decision lowered
Advanced's and Agency's allowances on exactly that ground — one tenant's spam
run lands on the reputation every other tenant sends from — and set the
condition for raising any allowance again: abuse controls proven, domain
warm-up done, the capacity affordable and justifiable. **Nothing has met that
condition since**, and Starter is the cheapest paid tier, which makes it the
least-vetted door in the product.

Cost is not the argument and was never offered as one: the 500-send band was
about $0.45 a month of provider spend against a $16 annual-per-month price.
`55f728b50` recorded the margin effect as 61.5% → 63.3% at full band
utilization, which is a consequence of the decision and not a reason for it.

`4c06a5a55` is ratified on its own merits. It corrected an inversion: the
sending shape that costs the platform nothing — a domain the customer owns and
publishes records for — was gated at `whiteLabel`, while the shape that costs a
provider slot and three zone records was the default from Pro up.

### The condition for raising it

**A floor to raise, not a permanent shape** — the same words the 2026-08-30
entry used, and the same test. When the abuse controls are proven and warm-up
is done, Starter gets a band. Until then it is 0, and a tier that cannot send
says so rather than advertising a ration of zero.

### What this changes

- **Stripe: nothing.** There is no per-feature entitlement and no email-overage
  price object in the account; Starter's two price objects are untouched.
- **`aglyn.com/pricing`: nothing.** The 2026-09-07 republish already carried the
  row on all nine surfaces it appears on — one desktop compare build and eight
  mobile tab panels.
- **The console** stops printing `0 campaign emails/mo` on Starter's plan card,
  its comparison grid row and the current-plan chip. A band of zero now reads as
  the absence it is, matching the one-to-one row beside it.
- **The four responsive `/pricing` Figma frames still draw 500.** Declared in
  `FRAME_STALE_CELLS` in `tools/marketing/build-pricing-tables.mts`; the
  reconciler stays green and the divergence expires when the frames are edited.

### What it leaves open

Starter may send 50 one-to-one emails a day — about 1,500 a month, three times
the band removed — on the same shared pool, because that cap was sized against
COGS rather than against the reputation posture this decision rests on. The
one-to-one path also does not go through the new-workspace ramp that governs
campaigns. AGL-2680 carries it; it should be settled before `release_contacts`
is turned on.

---

## 2026-09-07 — The three `a1e8aaaca` rates are ratified: extra site $8 above Starter, dataset storage $0.36, CRM records $0.40 on Advanced and Agency

- **Decided by:** the account owner, 2026-09-07, asked whether to keep the three rates `a1e8aaaca` shipped on 2026-08-30 without an entry or to revert them to the 2026-08-18 lock's figures. Keep them; the Drive Pricing Decision Log entry of the same date carries the line-margin arithmetic behind each.
- **Scope:** pricing
- **Evidence:** `PLAN_PRICING[*].extraHostMonthlyUsd` (10 · 8 · 5 · 8 · 8 · 8, Starter → Agency), `extraDataGbMonthlyUsd` (0.36 on every paid plan) and `extraContactsUsdPer1k` (1 · 0.75 · 0.5 · 0.4 · 0.4 · 0.4) in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`, set by `a1e8aaaca` and `82c10f0f7`; `npm run check:pricing-drift` 92/92 in sync at 15:30Z, Stripe live `aglyn_{scale,advanced,agency}_extra_host` at $8; `tools/scripts/setup-stripe.mjs` and `apps/console/specs/published-pricing-table-parity.spec.ts` brought onto the same figures; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2652.

**Three charged rates are confirmed where the code and Stripe already have
them.** Nothing moves in code or in Stripe; what moves is the record, and the
one surface that still said otherwise — the extra-site row of
`aglyn.com/pricing`, which the reconciliation note below had left at $5 · $4
· $3 as the single row where the page and the code disagreed.

| Rate | Lock (2026-08-18) | Ratified |
|---|---|---|
| Extra site, per month (Starter → Agency) | $10 · $8 · $5 · $5 · $4 · $3 | $10 · $8 · $5 · **$8 · $8 · $8** |
| Extra dataset storage, per GB-month | $0.25 | **$0.36** |
| CRM records, per 1,000 over the band (Starter → Agency) | $1 · $0.75 · $0.50 · $0.40 · $0.25 · — | $1 · $0.75 · $0.50 · $0.40 · **$0.40 · $0.40** |

### Why each rate is where it is

- **The extra-site ladder stops descending because it was inverted against
  its own cost.** Storage and form submissions are per-host bands, so buying
  a host adds that tier's bands to the org's included allowance; under a
  ladder that descends with the tier, the tiers granting the most per host
  charged the least for one. Business stays $5 because it grants the
  smallest bands of the four.
- **$0.36 is the 50% line margin on dataset storage** against the $0.18 per
  GB-month Firestore stored-data cost; $0.25 carried 28%, close enough to the
  infrastructure pass-through's 23% that a retail add-on and a cost
  pass-through read as the same kind of number. This is the dataset line;
  the $0.0338 metered storage rate is untouched.
- **$0.40 is the floor of the records ladder, not another step down.**
  Against `perContactMonth` of $0.20 per 1,000, $0.25 was a 20% line margin
  on a retail price. Agency carries a rate because its band became finite
  in `82c10f0f7`, and a finite band with no rate is usage past a bound that
  is silently free — the 2026-08-21 rule run in reverse.

### What this changes, and what it does not

- **Stripe: nothing.** The live price objects have charged $8 since
  2026-08-31 and the drift check has said so on every run. `setup-stripe.mjs`
  still carried $5 / $4 / $3 and Agency $799 / $649, and is corrected in the
  same commit so a re-run cannot re-mint retired prices.
- **`aglyn.com/pricing`:** the extra-site cells go $5 · $4 · $3 → $8 · $8 ·
  $8 on Scale, Advanced and Agency. The parity spec's was/now assertion for
  that row collapses into one `toEqual`; `docs/PRICING_SURFACES.md` records
  the republish.
- **Existing customers:** no stored price changes hands. Live Stripe holds
  no Scale, Advanced or Agency subscription carrying an extra-host item; the
  dataset-storage overage has billed at $0.36 since the rollup first read
  the constant, and the records overage is still withheld from invoices
  while `release_contacts` is off.

---

## 2026-09-07 — Storefront membership subscriptions carry the processing pass-through

- **Decided by:** the account owner (AGL-2655) — the pass-through at cost that `/pricing` promises for one-time sales applies to recurring sales too
- **Scope:** pricing
- **Evidence:** `resolveSubscriptionFeePercent` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `libs/aglyn/src/lib/app-utils/subscription-processing-pass-through.spec.ts` and `libs/plugins/commerce/src/lib/server/checkout-subscription-fee-pass-through.spec.ts`; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log

**No advertised platform rate moves** — a 0% tier is still a 0% platform take. What
changes is that a storefront **subscription** now recovers Stripe's processing cost
the way a one-time sale has since 2026-08-19 (AGL-2152). Until now a membership sold
on a 0% tier went out with no fee parameter at all, and Aglyn paid Stripe's cost on
every cycle out of its own balance.

A Stripe Subscription accepts only `application_fee_percent` (two decimals, no cents
amount), so the fixed 30¢ is folded into the rate: `(rate × amount + fixed) ÷ amount`,
rounded **up** to the next hundredth of a percent, on top of the plan's own percent,
and sized on the recurring goods (tax and shipping excluded, the AGL-2317 basis). The
constants are the one-time path's own (`STOREFRONT_PROCESSING_PERCENT`, 6% + 30¢), so
repointing them moves both surfaces together. At those rates a $10 membership carries
9%, $25 carries 7.2% and $100 carries 6.3%; Business digital (2%) at $100 carries 8.3%.
Every tier carries it, mirroring the one-time rule exactly.

A subscription sold before this is carried onto the new figure by the renewal
re-price (AGL-2289) at its next paid invoice — no backfill. The staff revenue page
nets the pass-through out of subscription cycles as it does one-time sales.

## 2026-09-07 — AI assist credits past the included band are sold at the plan rate; an org may refuse at the band instead

- **Decided by:** the account owner, 2026-09-07, by directive, answering AGL-2653 — sell the overage by default and give the org a control to refuse at the band.
- **Scope:** pricing
- **Evidence:** `PLAN_PRICING.extraAssistCreditsUsdPer1k` ($3.00 Pro → $2.00 Agency, unchanged; `null` on Free, Starter and Enterprise); `libs/aglyn/src/lib/app-utils/assist-credits.ts` (`assistBandRefuses`, `assistMonthOverage`); `libs/tenant/data/admin/src/lib/server/assist-usage.ts` (`reserveAssistMessage`); `apps/console/app/api/billing/report-usage/route.ts`; `apps/console/app/api/billing/assist-overage/route.ts`; `cloud/firebase-firestore.rules`; `libs/aglyn/src/lib/app-utils/plan-entitlements.spec.ts` (the band-with-rate guard); the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2653.

**No charged rate moves.** The per-1,000 assist overage rates have been on
`PLAN_PRICING` and on `aglyn.com/pricing` ("AI assist, per 1,000 credits over
the included band") since the assist bands were sized; what changes is that
the platform now collects them. Until this entry `reserveAssistMessage`
refused every plan at its band, so the advertised rate was never billed.

### What was decided

- **Sold by default.** On every plan with a rate — Pro, Business, Scale,
  Advanced, Agency — an exchange past the included band is reserved, answered,
  and its credits are billed on the monthly invoice at
  `extraAssistCreditsUsdPer1k`, rounded to the cent beside the contacts, API
  and dataset-storage overages. The provider spend itself stays out of
  `billedCents`, priced into COGS exactly as before.
- **The org may refuse at the band.** `orgs/{orgId}.assistOverage.hardCap`
  (absent by default, read strictly as `=== true`) is the org's own switch.
  On, the assistant refuses at the band with a **402** that names the switch
  — "Stop AI assist at the included band", under Billing → Usage — and quotes
  the plan's rate. Written only through `/api/billing/assist-overage`
  (`billing.manage`, Admin SDK, audited to `adminAudit`), and denied to every
  client in the rules beside `storageOverage`.
- **Plans with no rate are unchanged.** Enterprise's band is contractual and
  stays a wall whatever the switch says; Free and Starter have no band. The
  switch cannot be turned on there (409), so a control that does nothing is
  never offered. Turning it off is always available.
- **The switch is read at the gate, never at the sweep.** `report-usage`
  bills what landed past the band; with the switch on that is at most the one
  exchange that crossed the line. A flip on the 1st cannot erase a month.
- **The operator ceiling.** `ASSIST_ORG_MONTHLY_COGS_LIMIT_USD` still binds
  when set explicitly, on both sides of the switch, and refuses in its own
  words. The $40 repo default remains a backstop for orgs with no band only;
  an org buying overage is bounded by the entitled monthly message cap.

### The guard, widened

`plan-entitlements.spec.ts` now pairs `assistCreditsPerMonth` with
`extraAssistCreditsUsdPer1k` and `emailSendsPerMonth` with
`extraEmailSendsUsdPer1k`: a positive band on a self-serve plan requires a
rate, a band of zero forbids one, and Enterprise carries none. Email had the
same shape and the same rate table, so it was covered in the same pass.

## 2026-09-07 — Enterprise's bands become finite fallbacks at twice Agency's; every numeric entitlement takes a per-org override; workflow and action runs carry a cost

- **Decided by:** Zach, 2026-09-07, by directive, on the pricing soundness audit of the same day — an Enterprise org provisioned without per-org figures was the one org on the platform whose worst-case cost had no bound on any axis; the fallback is now finite, an agreement raises it, and runs stop reading as free. The Drive Pricing Decision Log entry of the same date carries the arithmetic.
- **Scope:** pricing
- **Evidence:** `PLAN_ENTITLEMENTS.enterprise`, `ENTERPRISE_EMAIL_SENDS_PER_MONTH`, `ENTERPRISE_ASSIST_CREDITS_PER_MONTH`, `ORG_COGS_UNIT_RATES_USD.perRun`, `orgMonthlyCogsUsd`'s `runs` line, `bandwidthCeilingDegradesRender` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; the key-by-key relation and the override-precedence proof in `libs/aglyn/src/lib/app-utils/plan-entitlements.spec.ts`; the ninth cost axis in `apps/console/specs/tier-margin-floor.spec.ts`; `docs/PRICING_SURFACES.md` → *Enterprise has no price here, but it has bands*; AGL-2654.

**No charged price moves.** Enterprise has no list price and gains no rate;
no self-serve figure moves. What moves is **packaging** on the one custom-priced
tier, and the **cost model** every tier is judged by.

### What was decided

1. **Enterprise's bands are finite fallbacks: Agency's band × 2 on every
   axis Agency bounds**, and `UNLIMITED` only where Agency is already
   unlimited. Sites 200, storage 120 GB a site, bandwidth 3,080 GB, form
   submissions 50,000 a site, CRM records 1,000,000, one-to-one email 2,000 a
   day, campaign email 260,000 (from the 250,000 default), workflow runs
   4,000,000, action runs 2,000,000, API calls 10,000,000, seats 200 (max
   1,000), collaborators 500 a site (max 2,000), datasets 4,000 (max 10,000),
   dataset storage 1,000 GB, assist 116,000 credits, POS registers 40,
   inventory locations 100. `formsPerHost` stays the flat ceiling every plan
   carries (2026-08-30). `meteredInfraPassThrough` stays `false` and every
   rate stays the sentinel, so the fallbacks are **caps**: past one the gate
   refuses, exactly as Free's does. A contracted per-org value still wins.
2. **A per-org `entitlements.*` override is honored on every numeric axis**
   — the mechanism that existed for campaign email, saved forms and assist is
   the mechanism for all of them, proved key by key. It is how an agreement's
   numbers are written, and why a finite fallback is safe to hold.
3. **Workflow and action runs carry a unit cost of $0.000012** — about 12
   Firestore reads, 2 writes and a moment of compute per run at nam5 and
   Fluid-compute list prices, derived from the run paths because nothing
   measurable exists (runs execute inside the request that fired the event,
   Cloud Logging carries no per-run entry, and the project logged no run in
   the 14 days to this date). It is COGS, not a price: no plan bills runs. It
   enters `orgMonthlyCogsUsd`, the staff margin surfaces and the whole-plan
   guard, where it takes the last of the room the bandwidth resize left —
   Agency's 3,000,000 runs are $36 a month that read as nothing before.
4. **The bandwidth abuse ceiling no longer degrades an Enterprise site.** It
   keyed on "does not meter", which Enterprise shares with Free; with a
   finite band that would have taken a contracted customer's site off the
   air three times past a default nobody chose. It still trips, flags the
   host and pages staff.

### The guardrail

With the runs term, every band at 100%, at the annual price net of Stripe:
Starter 30.0%, Pro 0.4%, Business 0.3%, Scale 0.8%, Advanced 1.3%, Agency
1.5% (monthly 53.1 / 29.3 / 27.9 / 27.8 / 25.3 / 19.9). Business's headroom
is $0.27 a month; a run rate above $0.0000147 would take it under.

### What does not change

Every price. Every self-serve band. `meteredInfraPassThrough` on every plan.
The Enterprise feature set (SSO and white-label on the plan). The form abuse
ceiling.

---

## 2026-09-07 — The margin invariant is held at the annual price, net of Stripe, with the CRM terms; five bandwidth bands come down to what that price carries; the bandwidth abuse ceiling is 3× the band

- **Decided by:** Zach, 2026-09-07, by directive, on the pricing soundness audit of the same day — the platform's invariant, that a customer cannot cost more than they pay by using exactly what they were sold, is held at the **annual** price (the yearly price ÷ 12), net of Stripe's 2.9% + 30¢ (the fixed part amortized over the one annual charge), with the CRM seat term ($0.06 a collaborator-month) and the one-to-one email term (the daily cap × 30 × $0.0009) counted, at the modeled page-view rate — the 627 KB `perPageView` calibration stays as it is. The Drive Pricing Decision Log entry of the same date carries the cost model and the arithmetic.
- **Scope:** pricing
- **Evidence:** `PLAN_ENTITLEMENTS[*].bandwidthGb` and `BANDWIDTH_ABUSE_CEILING_MULTIPLE` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; the whole-plan guard in `apps/console/specs/tier-margin-floor.spec.ts`, which now prices the annual price net of Stripe with the two CRM terms, pins every tier at both prices, and carries the mutation at the 2026-09-05 bands; `apps/console/specs/published-pricing-table-parity.spec.ts` → *Bandwidth / mo*; `tools/marketing/pricing-copy/tables.json` (regenerated); `apps/docs/docs/workspace-and-billing/billing-and-plans/bandwidth.md`; AGL-2651.

**No charged price moves.** Plan prices, add-on prices, both fee ladders, the
three metered pass-through rates and every retail overage ladder are what the
2026-08-18 lock and the 2026-08-31 Agency entry left them. What moves is
**packaging**: five included bandwidth bands, and a containment multiple that
was never a price.

### What was decided

1. **The invariant is stated at the annual price, net of Stripe, over every
   cost the platform can name.** The guard that stood until today judged the
   monthly price, gross of the processing fee, and summed the metered axes
   alone; it read +10.0 / +10.9 / +8.3 / +6.7 / +9.1% on Pro through Agency.
   At the annual price, net of the fee, with the seat and one-to-one email
   terms of the 2026-09-05 decision added, the same bands read −44.1 / −36.5 /
   −37.5 / −33.9 / −19.4%, and at the monthly price Pro and Advanced were
   already negative (−1.7%, −1.2%).
2. **Bandwidth comes down to what the annual price carries.** Pro 225 → 125
   GB, Business 400 → 185 GB, Scale 700 → 290 GB, Advanced 1,000 → 345 GB,
   Agency 3,000 → 1,540 GB (the page reads "1.54 TB"). Free (2 GB) and Starter
   (50 GB) do not move — Starter was never under water. Bandwidth is 58–70% of
   every paid tier's cost and the only lever that moves the number; every
   other band stays where the 2026-08-30 and 2026-09-05 entries put it.
   Metered plans keep serving past the band and bill at the unchanged $0.13
   per 1,000 views.
3. **The bandwidth abuse ceiling is 3× the band, from 10×.** A cap, not a
   price: it flags a site and pages staff, and on a metered plan it changes
   nothing a visitor sees. Lower because the meter under it is priced for a
   627 KB page while the platform serves 1,054 KB — past the band every 1,000
   views bills $0.13 and costs about $0.17 — so the tail a plan can run up
   before anyone looks is a loss that grows with the traffic; at 10× that tail
   was open-ended on Agency. The 100,000-view floor and the form ceiling's 10×
   are unchanged.

### The guardrail

`apps/console/specs/tier-margin-floor.spec.ts` asserts, over
`PLAN_ENTITLEMENTS`, `PLAN_PRICING`, `ORG_COGS_UNIT_RATES_USD` and
`netOfProcessorFee`, that no paid tier is negative at 100% of every band at
the annual price, and pins the figures at both prices. With every band at
100%: Starter 30.0% annual / 53.1% monthly, Pro 0.7 / 29.5, Business 1.5 /
28.8, Scale 2.5 / 29.0, Advanced 4.4 / 27.5, Agency 4.9 / 22.6. Thin on
purpose — the bands were cut to what the price carries and no further,
because every gigabyte cut is capacity the customer no longer has.

The same guard pins what the OTHER page-view rate says: at the 1,054 KB page
the platform actually serves ($0.000168 a view at the calibration's own
per-KB basis) every paid tier is negative at the annual price again — Starter
−7.2%, Pro −37.5%, Business −20.8%, Scale −16.8%, Advanced −9.4%, Agency
−12.6% — and positive at the monthly one. Recorded as a fact beside the
decision, not as a decision: the bands were sized at the modeled rate, and
closing that gap is a page-weight or a rate decision that this entry does not
make.

### What does not change

Every price. `perPageView` and the two other pass-through rates, and the
+30% markup on them. The Free and Starter bands. The storage, form, records,
campaign email, one-to-one email, seat, dataset, API and assist bands on every
tier. `meteredInfraPassThrough` on every plan. The form abuse ceiling.

---

## 2026-09-07 — Reconciliation note: `aglyn.com/pricing` republished to the bands the code enforces (not a decision)

- **Decided by:** nobody — a record; the session that republished the page, under the 2026-09-05 rule that the code is authoritative where an older figure disagrees. No charged price moves and nothing here is a new decision.
- **Scope:** pricing
- **Evidence:** screen `v0clP6xQl-`, version `zj-21jtrPG`, published 2026-09-07 12:54Z; `PLAN_ENTITLEMENTS` and `PLAN_PRICING` at `c224b7382` (v1.0.0-beta.77); `apps/console/specs/published-pricing-table-parity.spec.ts`, whose `PUBLISHED` literals were re-transcribed from the page the same day; the same-dated entry in Drive → Pricing & Packaging → 05-Pricing-Decision-Log; AGL-2656.

**No charged price moves.** The page was carrying figures the code had stopped
enforcing on 2026-08-30 and 2026-08-31, and the CRM launch republish brought
it onto the code. This entry exists so the was → now of every row is on
record in the repo, next to the spec that pins the now.

### What the page shows now (7 self-serve columns; Enterprise reads "Talk to us")

| Row (page label) | Was | Now (= the code) |
|---|---|---|
| Storage per site | 250 MB · 2 · 10 · 50 · 75 · 100 · 200 GB | 250 MB · 2 · 10 · 20 · 30 · 40 · 60 GB |
| Bandwidth / mo | 5 GB · 50 · 250 · 1 TB · 2.5 · 5 · 20 TB | 2 GB · 50 · 225 · 400 · 700 GB · 1 TB · 3 TB |
| Form submissions / mo → **per site** (relabeled) | 20 · 200 · 1,000 · 10,000 · 50,000 · 100,000 · Unlimited | 20 · 200 · 1,000 · 8,000 · 25,000 · 40,000 · 25,000 |
| Contacts included → **CRM records included (contacts, companies & deals)** | 100 · 1,000 · 10,000 · 100,000 · 500,000 · 1,000,000 · Unlimited | 100 · 1,000 · 10,000 · 50,000 · 100,000 · 150,000 · 500,000 |
| **CRM suite: leads, companies, deals & tasks** (new row) | — | — · ✓ from Starter; Enterprise ✓ |
| **One-to-one emails / day** (new row) | — | — · 50 · 150 · 200 · 300 · 500 · 1,000 |
| Email sends / mo → **Campaign emails / mo** | — · 500 · 5,000 · 50,000 · 100,000 · 125,000 · 250,000 | — · — · 5,000 · 25,000 · 40,000 · 65,000 · 130,000 |
| Add-on: Contacts → **CRM records, per 1,000 over the included band** (Starter → Agency) | $1 · $0.75 · $0.50 · $0.40 · $0.25 · — | $1 · $0.75 · $0.50 · $0.40 · $0.40 · $0.40 |
| Add-on: Extra dataset storage, per GB-month (Starter → Agency) | $0.25 ×6 | $0.36 ×6 |
| Add-on: Extra site, per month (Starter → Agency) | $10 · $8 · $5 · $5 · $4 · $3 | **unchanged, deliberately** — the code says $8 on Scale, Advanced and Agency; open as AGL-2652 |
| Plan cards and room-to-grow strips | Starter "500 campaign emails/mo"; Scale strip "2.5 TB · 100,000"; Advanced "125,000"; Agency "250,000"; Enterprise "unlimited campaign emails" | Starter "CRM: leads, companies, deals & tasks"; Business "25,000 campaign emails/mo"; Scale strip "700 GB bandwidth · 40,000 campaign emails/mo"; Advanced "65,000"; Agency "130,000"; Enterprise "campaign email volume by agreement" |

Everything else on the page — prices, seats, datasets, records per dataset,
workflows, products, POS, both fee ladders, API, and the metered rates $0.13 /
$0.065 / $0.0338 — already equaled the code and is untouched.

### Why the code won over the two 2026-08-30 Drive entries

The Drive log's two 2026-08-30 entries, "Infrastructure bands are resized to
what the price can carry, and Agency is repriced" and "Advanced and Agency
email allowances come down to what the platform can deliver" (the second is
mirrored below), were superseded the same day by commits that never got an
entry of their own:

- `82c10f0f7` took bandwidth to 400 / 700 / 1,000 / 3,000 GB and the contacts
  bands to 50,000 / 100,000 / 150,000 / 500,000, and `72aa20742` took Pro to
  225 GB — the first entry's own invariant, no tier negative at 100% of its
  bands, is what forced the second cut. Storage and form bands match that
  entry as written.
- `b8ab5837f` took campaign emails on Business → Agency to 25,000 / 40,000 /
  65,000 / 130,000 and gave Enterprise a finite 250,000 default; `55f728b50`
  (2026-08-31) took Starter to 0, because a campaign band obliges a per-site
  sending domain.
- `a1e8aaaca` moved dataset storage $0.25 → $0.36, extra host $5 / $4 / $3 →
  $8 and the Advanced / Agency contacts rate to $0.40 with **no entry** in
  either log. Those three are open as AGL-2652; the page shows $0.36 because
  `checkDataStorageQuota` already bills it, and keeps $5 / $4 / $3 because the
  extra-site figure has not been decided.

Open owner decisions this note does not make: AGL-2651 (plans negative at
100% of their bands at the annual price — bandwidth), AGL-2652 (the three
`a1e8aaaca` rates), AGL-2653 (assist overage), AGL-2654 (Enterprise fallbacks
and runs cost), AGL-2655 (membership subscriptions and Stripe's fee).

---

## 2026-09-05 — CRM records band, the CRM suite gate and one-to-one email caps

- **Decided by:** Zach, 2026-09-05, by directive — the CRM must never run negative, must hold an 80% gross margin at full utilization, and is available only from a minimum tier. The figures below were chosen under that directive and are recorded as the decision; the Drive Pricing Decision Log entry of the same date carries the cost model and the arithmetic.
- **Scope:** pricing
- **Evidence:** `PLAN_ENTITLEMENTS[*].features.crm` (`false` on Free, `true` from Starter), `PLAN_ENTITLEMENTS[*].crmEmailsPerDay`, `checkCrmRecordsQuota` and `checkCrmEmailQuota` in `libs/aglyn/src/lib/app-utils/plan-entitlements.ts`; `countCrmRecords` in `libs/tenant/data/admin/src/lib/server/crm-records.ts`; the CRM-axis margin guard in `apps/console/specs/tier-margin-floor.spec.ts`; AGL-2611.

**No charged price moves.** Plan prices, add-on prices, both fee ladders, the
three metered pass-through rates and the contacts overage ladder are what the
2026-08-18 lock and the 2026-08-31 Agency entry left them. What moves is
**packaging**: which tiers include the CRM suite, what the contacts band
counts, and one new bounded quantity with a per-plan cap.

### What was decided

1. **The CRM suite is included from Starter.** `features.crm` is `false` on
   Free and `true` on every other plan. Free keeps the **Contacts** section —
   the list, tags, notes, segments, CSV import and export, which is the capture
   projection the email audiences read — and sees Leads, Companies, Deals,
   Tasks, Reports and Fields locked with the console's standard upgrade
   affordance. The CRM automation steps refuse into the run history, the
   `crm:*` REST resources answer `plan_required`, and the two CRM dashboard
   cards do not render. Starter rather than Pro because the field prices a CRM
   seat at $14–25 a month and Starter with the suite included is the
   competitive entry; gating higher hands the small-business buyer to a free
   CRM elsewhere.
2. **The contacts band becomes the CRM records band.** `contactsPerHost` keeps
   its persisted key and its numbers (100 · 1,000 · 10,000 · 50,000 · 100,000 ·
   150,000 · 500,000 · Unlimited) and now counts **contacts + companies +
   deals**. Overage meters at the unchanged `extraContactsUsdPer1k` ladder,
   still withheld from invoices while `release_contacts` is off. Free's hard
   band refuses the 101st record across the three collections. Tasks and
   activities are not counted; the activity log is capped at 5,000 entries per
   record (`CRM_ACTIVITIES_PER_RECORD_CEILING`).
3. **One-to-one email is capped per organization per UTC day:** Free 0 ·
   Starter 50 · Pro 150 · Business 200 · Scale 300 · Advanced 500 · Agency
   1,000 · Enterprise unlimited. A hard pace with no overage rate on any tier;
   every send still counts on the `emailSends` cost meter. The caps are the
   counts at which every plan holds an 80% CRM-axis margin at its **annual**
   price with the whole day spent — not a usability figure.
4. **No new seat add-on.** A CRM user is an organization member, already
   priced by the seat and collaborator add-ons; a per-seat CRM SKU would charge
   the same person twice.

### The guardrail

`apps/console/specs/tier-margin-floor.spec.ts` asserts, over
`PLAN_ENTITLEMENTS`, `PLAN_PRICING` and `ORG_COGS_UNIT_RATES_USD`, that no
priced plan's CRM-axis cost at 100% utilization —
`contactsPerHost × perContactMonth + membersPerHost × $0.06 +
crmEmailsPerDay × 30 × perEmailSend` — exceeds 20% of its annual monthly
price, and pins the figures: Starter $1.73 of $16, Pro $6.65 of $39, Business
$18.40 of $99, Scale $32.60 of $179, Advanced $49.50 of $299, Agency $142.00
of $1,049. `libs/aglyn/src/lib/app-utils/plan-entitlements.spec.ts` asserts
that a band with no overage rate is either unlimited or refused at the line,
so neither the Free records band nor any tier's email cap can be silently
exceeded.

### What does not change

The Free contacts band, the overage ladder, the `release_contacts` withholding,
the dynamic-list materializer budget, the 5,000-row import ceiling, the bounded
report windows and the API rate limits are all as they were. The cost model's
`perContactMonth` ($0.20 per 1,000) stands; a company or a deal costs less to
hold than a contact, so counting them at the contacts rate over-covers them.

---

## 2026-08-31 — The dedicated sending subdomain becomes an entitlement, so one org can be granted one

- **Decided by:** the account owner — the gate moves to the mechanism every other capability uses, which makes a per-org grant real rather than a field nothing reads.
- **Scope:** packaging
- **Evidence:** `dedicatedSendingDomain` is `false` on Free and Starter and `true` from Pro up, which is the same ladder the plan floor described. The staff override route writes `entitlements.features` from `Object.keys(PLAN_ENTITLEMENTS.free.features)`, so adding the key is what makes the grant writable at all.

**No charged price moves and no plan's default capability moves.** Every tier
carries exactly what it carried before.

### What changes

The claim path read the org's `plan` word against a floor, so a per-org grant
of this capability was inert: staff could write it, the write succeeded, an
audit row was recorded, and nothing consulted it. Read through
`checkEntitlement`, the same document decides the answer.

Two consequences follow from resolving the whole org rather than one field:

- **A grant takes effect.** A Starter org staff have granted may request a
  dedicated subdomain without being moved to Pro — which is the support case
  this gate meets most often, and which previously cost the account a repricing
  that also moved eight quotas.
- **A dead subscription revokes.** `resolveEffectivePlan` reads a canceled or
  unpaid subscription down to `free`, so an org that stops paying stops
  claiming NEW subdomains. Sites it already holds keep theirs: the pinned-label
  early return sits above the gate, and a downgrade has never repossessed a
  name that has earned sending reputation.

### What does not change

The grant is not a way past the ceiling. A claim is still one of three
conditions — a merchant asks, the org carries the capability, and
`AGLYN_SENDING_DOMAIN_CAPACITY` has room — and a site refused at any of them
sends on the shared pool rather than not at all. `whiteLabel` does not move;
it stays Agency and Enterprise, and the parity assertion that fails if the
sending gates are ever conflated with the brand gate stays green.

`DEDICATED_SENDING_DOMAIN_MIN_PLAN` survives only as the name an upsell
quotes, and is now derived from `PLAN_ENTITLEMENTS` rather than declared beside
it, so the tier a refusal names cannot disagree with the tier the gate
enforces.

---

## 2026-08-31 — A dedicated sending subdomain is requested, not issued

- **Decided by:** the account owner — degrading to the pool at the ceiling is an improvement and not the same thing as scaling, so the demand curve moves rather than only the failure mode.
- **Scope:** packaging
- **Evidence:** three code paths claimed a platform subdomain with nobody asking — `provisionHost` at site creation, `claimOrgSendingDomains` from the billing webhook's plan transition, and `claimUnprovisionedHosts` from the console sweep. All three were gated on the plan, so demand for a bounded resource tracked paying customers. Resend's self-serve ceiling is 1,100 domains and five are used today.

**No price and no entitlement value moves.** `customSendingDomain` and
`DEDICATED_SENDING_DOMAIN_MIN_PLAN` are both unchanged; what changes is when a
subdomain is claimed.

### What the earlier entry got right, and what it did not fix

Making an unverified platform subdomain fall back to the pool turned a ceiling
from an outage into a degradation, which was worth doing on its own — a paying
site refused every message, receipts included, between claim and verification.

It did not make the count scale. `D` still grew automatically with every
paying customer, so at 100,000 hosts with 10% paying the demand is 10,000
domains against roughly 1,095 of headroom. The failure that leaves is a promise
problem rather than an outage: customers past the ceiling are silently pooled
after being sold reputation isolation, and nothing tells them or us which ones
they are.

### The asymmetry, applied one layer down

A customer-owned domain costs the platform zero records in its own zone and no
place in the re-verification sweep, and now starts at Pro. A platform subdomain
costs a provider slot, three zone records and a permanent sweep entry — and
gives the merchant **no branding benefit over a pool member**, only isolation.
Handing out the expensive one automatically while the free one had to be found
is the same inversion the entitlement change corrected a layer up.

So the subdomain is offered rather than issued:

- The three automatic claim paths are removed. `claimOrgSendingDomains` and
  `claimUnprovisionedHosts` are deleted rather than gated, because both existed
  only to claim without being asked.
- `ensureHostSendingDomain` is renamed `requestHostSendingDomain` and takes a
  required `requestedBy`. The rename is the structural half: `ensure…` invites
  a defensive call, and a process has no honest value for `requestedBy`.
- Pro's default is the pool for transactional mail, with a domain the merchant
  owns as the promoted route to isolation and an issued subdomain as the answer
  for somebody who cannot publish DNS.

### The merchant is not left stuck

Marketing still needs a domain of the site's own, so the refusal a Pro merchant
meets now names both routes and points at the card, and the card carries the
offer directly under the identity readout. Both were required: a refusal naming
a control that is not on screen is the same dead end as no control at all.

### The ceiling is watchable before it binds

`atCapacity` alone is observable only once it has already cost something, and
the remedy is a billing change plus a config deploy. The provisioning route now
reports `remaining` and `used` as a `0`–`1` share alongside it, and the sweep
warns from 80% spent — a share because deployments differ by two orders of
magnitude, with the absolute count beside it because a share is unreadable at
an allowance of 10.

### The resulting curve

`4 + R + C`, where `R` is subdomains merchants requested — bounded by the
ceiling AND no longer growing with anything automatic — and `C` is customers
who brought their own, which costs our zone nothing. Zone records are `12 + 3R`.
Nothing in it is a function of host count or of paying-customer count.

---
## 2026-08-31 — Agency is $1,299/mo and $1,049 annual, and the pin catches up to it

- **Decided by:** the account owner, confirming the raise made under the authorization to fix tier margins — Agency was the worst margin on the ladder and the most underpriced against the field.
- **Scope:** pricing
- **Evidence:** `PLAN_PRICING.agency.basePriceMonthlyUsd` 799 → 1299 and `basePriceAnnualMonthlyUsd` 649 → 1049 in `a1e8aaaca`; Stripe `aglyn_agency_v2` $1,299 and `aglyn_agency_v2_yearly` $12,588, both new objects since a Stripe price is immutable and the $799 pair is archived; `npm run check:pricing-drift`.

**A charged price moves.** This is the first entry since the Sept-1 lock that says so, and the lock is not being weakened — the pin moves *with* this record, which is the procedure the lock defines rather than an exception to it.

Agency included 100 hosts, 20 TB of bandwidth and an unbounded form-submission band against $799. Bandwidth is the driver: one GB is 1,748 page views at `ESTIMATED_PAGE_TRANSFER_BYTES`, so 20 TB alone measured about $3,495/month of platform cost against a $799 subscription. The bands came down in the same change; the price had to move as well because the two were set in different places at different times and nothing had ever multiplied one by the other.

$1,299 still undercuts every comparable: Duda charges roughly $1,396–1,493/mo for 100 sites, BigCommerce Enterprise starts at $1,499, Shopify Plus at $2,300.

Every customer-facing surface now carries $1,299: the `/pricing` body, and the page's SEO description, which is a separate hand-edited field that propagates into `<meta name="description">`, `og:description` and `twitter:description`. The description trailed the body for several hours — a page can read correctly while every search result and shared link still quotes the old price. `docs/PRICING_SURFACES.md` lists all nine places a price change has to reach, which of them nothing can check, and why one request against the live page is not enough to confirm a publish.

## 2026-08-31 — A custom sending domain starts at Pro, and the platform subdomain becomes best-effort

- **Decided by:** the account owner — the cheap shape is unlocked down the ladder and the expensive one is made degradable, so the platform's domain count stops growing with paying sites.
- **Scope:** packaging
- **Evidence:** the sending model has three shapes (`docs/design/email-sending-domains.md` §"What the model is instead"). The shared pool is flat — 4 provider domains and 12 DNS records at any number of sites. A **customer-owned** domain costs one provider slot and **zero** records in our zone, because the customer publishes them. A **dedicated platform subdomain** costs a provider slot, three records in our zone and a permanent place in the re-verification sweep, per site. Resend's self-serve ceiling is 1,100 domains (Scale's 1,000 plus a one-time +100 add-on toggle, not a repeatable per-100 purchase); five are used today.

**No charged price moves.** This adds a capability to Pro and above; every
price stays where the Sept-1 lock put it.

### The inversion

The option that costs the platform nothing was gated on `whiteLabel` — Agency
and Enterprise — while the option that costs it a slot, three records and a
recurring check was the default from Pro up. At 100,000 hosts with 10% paying
that is 10,000 dedicated domains against a 1,095-domain headroom, 30,000 zone
records, and about ten hours of Vercel's 50-records-per-minute creation limit.

Both halves are corrected:

- **`customSendingDomain`** is a new entitlement, held from Pro up, and it is
  what the two sending routes read. It is deliberately **not** `whiteLabel`:
  that flag replaces the Aglyn brand across every surface — product name, logo,
  colors, support URL, console chrome, favicon — and widening it would hand Pro
  a set of unrelated Agency features. Sending as your own name is one narrow
  consequence of white-labeling, not the whole of it. `whiteLabel` itself is
  untouched and stays Agency and Enterprise.
- **The dedicated subdomain becomes an optimization on top of the pool.** A
  site whose subdomain has not verified — the ceiling reached, a zone write
  failed, the sweep not yet run — sends its transactional mail on the pool and
  keeps sending it.

### What the second half fixes, which was a live defect

A claim pins `hosts/{id}.sendingDomain` before any vendor is called, and the
resolver read that as a merchant's SELECTION. So between the claim and a
successful verification a **paying** site refused every message it sent,
receipts included, while a free site — never issued a subdomain, so never
holding a selection — sent on the pool perfectly well. Capacity exhaustion
would have converted a purchasing decision into an outage for exactly the tiers
that pay.

The line the resolver now draws is **whose domain it is**, not whether one is
verified. A customer's own unverified domain still refuses outright: there the
merchant published DNS and told us what their recipients would see, and sending
as somebody else is not a degraded way of honoring that. A platform subdomain is
a name we chose, provisioned and pointed the site at, so there is no instruction
to contradict. Marketing is unchanged and still refuses on the pool, because one
merchant's complaint rate must not be charged against every other site's
password resets.

### The resulting cost curve

Domain count is `4 + (customers who bring their own) + (dedicated subdomains
issued, bounded by AGLYN_SENDING_DOMAIN_CAPACITY)`. Only the middle term grows,
it grows with willingness to pay rather than with signups, and it costs nothing
in our zone. The ceiling on the last term is now safe to enforce: reaching it
costs delivery isolation, never receipts.

---

## 2026-08-28 — Fourteen commits cited issue ids that never existed; history stands and a guard refuses the next one

- **Decided by:** the account owner — the history is not rewritten, the citations are corrected in place, and the issue-creation freeze holds.
- **Scope:** policy, tooling
- **Evidence:** AGL-2500; `tools/scripts/check-linear-ids.mjs`, `tools/scripts/linear-issue-ceiling.json`; commits `363d03156`…`b14b3c3b3`

Fourteen commits on `main` cite **AGL-2508–2521** against a workspace whose
highest issue is **AGL-2499**. The ids reached source comments as well, where
they outlive the commit message that carried them. A commit citing a
non-existent issue is worse than one citing none: citing none says there is no
ticket, while citing AGL-2515 says there is context to find and sends the
reader to a 404 — so the reader concludes their own access is broken, and the
cost is paid by every future reader instead of once by the author.

**History is not rewritten.** `main` is shared and 84 commits were already
unpushed; rewriting them to fix a comment would cost more than the comment is
worth. The citations are corrected where they live, and
`npm run check:linear-ids` refuses the next one — comparing against a **cached
ceiling** checked into the repo rather than the Linear API, because
`LINEAR_API_KEY` is set nowhere and a guard built on a credential nobody has
set is born inert.

⛔ **A fabricated id may not be made real by creating the issue.** The
issue-creation freeze stands. Retag the work to the issue that genuinely covers
it, or drop the tag.

⚠️ A **second, worse** form of this exists and the guard cannot see it: commits
citing ids that *do* resolve and look correct, but describe unrelated work.
Those are found by blame, not by a ceiling — 84 of the 356 references to
**AGL-1476–1490** were written by those commits and 250 are legitimate, so a
find-and-replace over the range corrupts correct citations.

⚠️ It is **not confined to that range**. `AGL-2501` (Components page: real table
and Create button) carried the entire console list-pagination arc, and
`AGL-2306` (a rejected plugin version stays advertised) was cited by the
citation guard itself. Both now have real issues — AGL-2501 and AGL-2500.

## 2026-08-30 — The saved-form catalog: a per-plan ladder was built, then withdrawn for one flat ceiling

⚠️ **Read the amendment at the end of this entry before acting on anything in
the middle of it.** The ladder described below was built, published, and then
withdrawn the same day on the evidence it had itself gathered. The competitor
table is the reason the ladder is gone and is the durable part of this entry.

- **Decided by:** the account owner. First that the catalog should be a per-plan allowance published on every pricing surface, with the top tiers uncapped; then, on reading the vendor comparison this work produced, that the axis should not be priced per tier at all.
- **Scope:** packaging
- **Evidence:** `OrgEntitlements.formsPerHost` exists and is enforced, but does not vary by plan: `FORMS_PER_HOST_CEILING = 500` on every plan carrying `reusableComponents`, and `0` on Free. Enforced at `apps/console/app/api/hosts/resources/route.ts` (`quotaKey`, inside the create transaction). Published on the billing usage meters and the staff entitlement editor; **not** on the pricing tables and **not** on the plan cards. `FORMS_MAX_PER_HOST` in `libs/aglyn/src/lib/app-utils/forms.ts` is a listing window, never a ceiling.

**No charged price moves.** This adds an allowance and raises a ceiling; every
price stays where the Sept-1 lock put it.

`FORMS_MAX_PER_HOST = 50` was one flat number for all eight plans, on no price
list and in no document. It is now `formsPerHost`, a per-site catalog size the
plan decides.

### The two form dimensions, and why the count is not the lever

`formSubmissionsPerMonth` already exists, is already tiered
(20 / 200 / 1k / 10k / 50k / 100k / Unlimited / Unlimited), and is already
metered at cost × 1.30. **It is untouched.** What moves is the other axis: how
many saved form DEFINITIONS one site may hold.

Verified against live vendor pricing pages on 2026-08-30:

| Vendor | What they gate | Numbers |
|---|---|---|
| Squarespace | nothing — no form count, no submission cap; only form *analytics* is tiered | — |
| Webflow | submissions on the FREE tier only; paid plans advertise "unlimited form submissions"; features (file upload) are the paid lever | 50 on Starter, unlimited above |
| HubSpot | neither — forms are free and unlimited; the meter is marketing contacts | 1k / 2k / 10k contacts |
| Typeform | responses per month; "Number of forms — Unlimited" on every tier, stated verbatim | 100 / 1k / 10k responses |
| Mailchimp | neither — "as many forms as needed per audience"; contacts and sends are billed | — |
| Wix | **form count**, tightly | 4 / 10 / 25 / 75 |
| Jotform | form count AND submissions — a form-first product where the form is the billable unit | 5 / 25 / 50 / 100 forms |

Five of seven cap form count at nothing at all. Webflow, historically the
poster child for per-plan submission caps, has abandoned that lever above its
free tier. Only Wix meters form count among website builders, and its numbers
are tight enough to be a known friction point.

**So the count is set as an abuse ceiling that a real customer never meets, not
as a lever.** It is generous against both vendors that do meter it, and it
disappears entirely from Advanced up.

⚠️ **The table below is the WITHDRAWN proposal**, kept because the comparator
column is the working that led to dropping it. The shipped number is one flat
500 on every plan in it.

| Plan | Saved forms / site (withdrawn) | Nearest metering comparator |
|---|---|---|
| Free | — | HubSpot/Typeform/Mailchimp give free forms; see the open question below |
| Starter $25 | 50 | Wix Core 10 @ $29 · Jotform Bronze 25 @ $39 |
| Pro $56 | 200 | Wix Business Elite 75 @ $159 · Jotform Gold 100 @ $129 |
| Business $139 | 500 | past every published competitor number |
| Scale $249 | 1,000 | — |
| Advanced $399 | Unlimited | matches the tier's "headroom on every limit" posture |
| Agency $1,299 | Unlimited | — |
| Enterprise | Unlimited | contract-bound |

**Nobody loses capacity.** Starter is set at exactly the flat 50 every plan had,
so the change only ever grants.

### Where it is enforced, and where it deliberately is not

The allowance refuses the CREATE of the next form, inside the transaction that
counts, and nothing else. A site whose allowance is spent — including one that
spent it by downgrading — keeps every form it built, editable and readable, and
every one of them keeps collecting. Submissions are metered revenue on their own
band, so a catalog ceiling that reached them would refuse the customer's leads
and the platform's billing in the same request.

⛔ **The catalog is not an `over-limit.ts` capacity and must not become one.**
Sites, manager seats and datasets are there because holding past a downgrade
means holding capacity the org is no longer entitled to, and the remedy is to
release some. Forms have no such remedy: they grandfather, in full, forever.

### What this deliberately did NOT do

- **No submissions change.** The bands and the metered rate are a charged price
  and are frozen. The comparison did not suggest moving them.
- **No forms add-on.** Extra forms are not sold, so no new price exists.
- **`reusableComponents` still gates access.** Free resolves to 0 because that
  entitlement is Starter-and-above and refuses the create before the count is
  reached. The number publishes what Free actually gets rather than a promise
  the route declines.

### Open question for the account owner

**Should Free get a small saved-form catalog?** Every free tier in the
comparison set offers forms — HubSpot and Mailchimp make free forms the
acquisition lever that fills the metered resource they actually bill. Free sites
here already accept 20 submissions a month from an unbound form on a page, so the
capability is half-present; what they cannot do is SAVE one as a reusable
definition. Granting it means moving the form entity off `reusableComponents`,
which is a packaging change on a published feature-matrix row and needs a
decision, not an implementation.

### Amended the same day — the ladder is withdrawn

**What happened, plainly.** The ladder above was designed, implemented and
published across the entitlements table, the plan cards, the usage meters, the
staff editor and the generated pricing tables. Building it required surveying
what the field actually charges for, and that survey is the competitor table
above: of seven vendors, five cap saved-form COUNT at nothing whatsoever,
Webflow abandoned the lever above its free tier, and the only two that meter it
are Wix and Jotform — the latter a form-first product where a form IS the
billable unit. The work's own conclusion was that the count is an abuse ceiling
rather than a marketing lever. The account owner read that and decided not to
price it per tier.

So the ladder is gone and the mechanism stays.

**The shape: one flat ceiling, not "unlimited".** `formsPerHost` resolves to
`FORMS_PER_HOST_CEILING = 500` on every plan that can build a form at all, and
to `0` on Free. It rides an entitlement key rather than a bare platform
constant for two concrete reasons: `checkQuota` is where a refusal can happen
inside the transaction that counts, and a per-org `entitlements.formsPerHost`
override is how one contract gets a larger catalog without moving the number
everyone else is measured against.

Unlimited-on-every-paid-plan was the alternative and was rejected. Unbounded
creation of form definitions is a storage and write vector that no price tier
makes safe, and removing the ceiling from the entitlement would have pushed it
back onto `FORMS_MAX_PER_HOST` — the page size of two listing reads. That
coupling is precisely the defect described below: one number serving as both a
customer-facing ceiling and a query bound means any future change to the page
size silently changes what customers may hold.

500 is generous by construction: five times Jotform's largest published tier
(100) and more than six times Wix's (75), and past any catalog a real site
builds. It is deliberately BELOW the 1,000-row listing window, so the window
always has headroom over the ceiling.

**Removed from the pricing surfaces.**

- The `Saved forms per site` row is gone from `tools/marketing/build-pricing-tables.mts` and from the generated `tools/marketing/pricing-copy/tables.json`. A limit identical on all eight plans differentiates nothing, and eight matching cells invite a reader to hunt for a difference that is not there.
- The `EXPECTED_MISSING` declaration that had been added for that row is gone with it. That map is checked in BOTH directions — an entry that stops diverging fails — so leaving it would have broken `check:pricing-tables`.
- The plan-card line no longer prints the catalog size. It prints the submissions band alone, which is genuinely tiered, genuinely metered and genuinely charged. The ceiling is still shown where it means something: on the per-site usage meters, beside that site's own count.

`check:pricing-tables` and `check:feature-matrix` are both clean.

**Kept, deliberately.**

- The enforcement path: `quotaKey: 'formsPerHost'` through `checkQuota`, inside the counting transaction.
- The rule that a ceiling refuses only the CREATION of the next form. Forms already built are never deleted, hidden or disabled, and a site above its ceiling keeps collecting submissions on every form it has. This is the standing capacity rule — a limit binds ALLOCATION, never ACCESS — and it is about future paying customers, not about legacy data.
- The decision NOT to add forms to `over-limit.ts`, for its stated reason: there is nothing to release. A flat ceiling strengthens this — the number is now identical on both sides of any downgrade, so a plan change cannot strand a catalog at all.
- `formSubmissionsPerMonth`, untouched. Tiered, metered, and part of a charged price.

**No charged price moves.**

### A defect the flattening exposed: a read bound worn as a cap

`FORMS_MAX_PER_HOST` was a hard `limit()` on two reads whose comments both
described it as a flat platform cap — the besigner entity picker and the inbox
submissions filter. While three plans resolved to unlimited, that was simply
false: a site could create more forms than either list could show, and both
would present the short list as the whole list with nothing on screen saying
otherwise. This is the defect class this codebase keeps meeting — **a read that
cannot see something reports the same thing as the thing not existing.**

Raising the constant does not fix it; it picks a larger number to be wrong at.
The flat ceiling removes the everyday case (500 held, 1,000 readable), but a
per-org override can still exceed the window, so the invariant is written
against the disclosure rather than the number:

- The inbox filter reads one document PAST the window, which is the only way truncation is knowable, shows at most a window's worth, and says "Showing the first 1,000 forms" when it cut the list. `inbox-paging.spec.tsx` pins both directions — it must say so when cut, and must NOT say so when the whole catalog fits.
- The entity-picker provider's comment no longer claims a flat cap. The picker fed from it still owes the same disclosure; that surface is another owner's.
- `forms.spec.ts` now requires the window to sit STRICTLY above the largest allowance, so the two numbers cannot silently collapse into one.

### Open question for the account owner — still open, and now sharper

**Should Free get a small saved-form catalog?** With the ladder gone, "forms are
the same on every plan" and "Free gets none" sit oddly together. Free resolves
to `0` not by a packaging choice but because the form entity rides
`reusableComponents`, which starts at Starter.

The comparison set argues one way. HubSpot and Mailchimp both make free forms
the acquisition lever that fills the metered resource they actually bill —
contacts and sends — and forms are exactly that shape here, since what this
platform meters is submissions. A Free site already accepts 20 submissions a
month from an unbound `Form` node on a page, so the capability is half-present
already; what a Free site cannot do is SAVE one as a reusable definition.

**This is the owner's call and was not decided here.** Granting it means moving
the form entity off `reusableComponents`, which is a packaging change on a
published feature-matrix row.

---

## 2026-08-30 — Advanced and Agency email allowances come down to what the platform can deliver

- **Decided by:** the account owner — Agency sold 1,000,000 campaign emails a month against a 360,000 deliverable ceiling, and the repair is to lower the allowance rather than buy capacity that abuse controls have not yet earned.
- **Scope:** pricing
- **Evidence:** `PLAN_ENTITLEMENTS.advanced.emailSendsPerMonth` (250,000 → 125,000); `PLAN_ENTITLEMENTS.agency.emailSendsPerMonth` (1,000,000 → 250,000); `libs/shared/util/email/src/lib/send-ceilings.spec.ts` → *R3 holds for the plans we actually sell*; full reasoning in Drive → Pricing & Packaging → 05-Pricing-Decision-Log

**No charged price moves.** Two entitlements come DOWN; every price stays where the Sept-1 lock put it.

One org may claim a quarter of the 2,000/hour platform rate — 500/hour, so 360,000 in a 30-day month is everything it could physically send. Agency's allowance needed about 2,000 hours inside a 720-hour month. Nobody had hit it because there are no customers, but an agency using what it bought would have been throttled to roughly a third with no explanation on any screen.

Advanced moves too, even though 250,000 was already deliverable: leaving it while Agency fell to 250,000 makes the two identical on this dimension across a 2× price step. The pair keeps a 2× step, and Agency sits at 69% of the ceiling — headroom for bursts, retries and warm-up.

Both are floors to raise once abuse controls are tested and the capacity is justifiable. `enterprise` stays `UNLIMITED` deliberately: it is contract-bound, and a number in the entitlement table would be fiction.

A guard now reads the shipped table rather than a number invented in the test file — which is why the model could be proven correct while the plans oversold.

---

## 2026-08-26 — CDN delivery moves to every plan; the feature matrix becomes a tracked, generated document

- **Decided by:** the account owner — the CDN path is the cheaper one to serve, so gating it raised the cost of the tier that pays nothing; the feature matrix becomes a tracked, generated document in the same pass.
- **Scope:** packaging
- **Evidence:** `PLAN_ENTITLEMENTS.free.features.mediaCdn`; `docs/feature-matrix.md` (generated); `npm run check:feature-matrix`; full reasoning in Drive → Pricing & Packaging → 05-Pricing-Decision-Log

**No charged price moves.** A feature moves DOWN into Free.

The gate had the economics backwards, because "no CDN" is not an absent feature
— it is a **different, more expensive delivery path**. Without the entitlement a
site serves absolute `firebasestorage.googleapis.com` URLs, so every visitor
pulls the **full-size original** from Storage egress with **no shared edge
cache**; the same entitlement covers responsive variants, so the ungated path
lost on bytes-per-request *and* origin-requests-per-byte at once. The free tier
was the most expensive tier we run, and the gate was what made it so.

⚠️ **The counterweight is real and was accepted, not missed:** this removes a
rung from the paid ladder. What paid tiers keep selling is storage quota, large
video uploads and the higher bands — not the delivery path.

**The matrix half.** These documents tracked prices; nothing owned the feature
matrix, which is why `mediaCdn` could be gated, published on `/pricing`, drawn
in Figma, and recorded in no pricing document at all. It is now generated from
`PLAN_ENTITLEMENTS` and CI-checked, because a hand-kept 8×34 table drifts on
the first change nobody mirrors — the exact failure being fixed.

---

## 2026-08-24 — Aglyn **is** a marketplace facilitator; commerce and plugin selling ship Sept 1

- **Decided by:** the account owner — Aglyn accepts marketplace-facilitator status, and commerce plus plugin selling ship on Sept 1. Gating storefront payments off for the beta was offered and **rejected**; do not re-propose it.
- **Scope:** packaging, tax, commerce
- **Evidence:** `f6131ace9`, `f7e5465f5`, `76cd31488` (AGL-1956); `npm run check:facilitator-charge-shape`; `CommerceModel.destinationChargeParams()` in `libs/plugins/commerce/src/lib/model/commerce-connect-transfer.ts`; Texas registration under AGL-1811

Every buyer-facing charge is a **destination charge** on Aglyn's own platform
account — `destinationChargeParams()` emits
`payment_intent_data[transfer_data][destination]`, and `Stripe-Account` /
`on_behalf_of` appear **nowhere in executable code**. Funds settle into Aglyn's
balance first and transfer out.

⚠️ **So Aglyn is the merchant of record, not the tenant.** Aglyn eats chargebacks
from its own balance and the shopper sees `AGLYN` on the statement. The design
that would have made the *merchant* the merchant of record is **direct** charges
(a `Stripe-Account` header, the Shopify shape) and that is not what was built.
Anyone reading "merchant of record = the merchant" into this decision has it
backwards, and every tax consequence follows from the real shape: facilitated
tenant sales count toward **Aglyn's own** economic-nexus thresholds.

⛔ The Texas taxpayer number is recorded in Linear. It must never appear in this
repo, in a file or in a commit message.

## 2026-08-24 — `LEGAL_DOCUMENT_VERSION` stays `v1` until launch; the hashes still move

- **Decided by:** the account owner — nothing has released, so no v2 exists to supersede a v1 nobody has accepted. Changes land inside v1 and the hashes are re-pinned.
- **Scope:** legal, change-control
- **Evidence:** `apps/console/constants/legal-documents.ts:75` and its docblock; `npm run check:legal-snapshots`

Pre-release with zero accepted acceptances, a `v2` would assert a version
history that never happened. Substantive changes fold **into** v1.

**The half that is not suspended:** the clickwrap hashes are still re-pinned
whenever the published text changes, and the re-captured bytes are archived over
`Acceptance-Snapshots/v1/<key>.txt` on Drive in the same pass. "Stay on v1" moves
the *label*, not the pin — a stale pin breaks clickwrap in the worse direction.
Re-acceptance itself stays.

⛔ Do not edit a legal document or a legal page from this file's authority.
Gdoc-first, and several are mid-publication.

## 2026-08-24 — Advertising consent is narrowed back to explicit opt-in

- **Decided by:** conformance to the **published** Privacy/Cookie policy, which is the authority — not a new product decision. Implemented under AGL-1649.
- **Scope:** policy, consent
- **Evidence:** `b42c1b071` (advertising requires an explicit yes, as the published policy states), preceded by `ca324b4e6`

Consent had been widened so advertising rode along with a broader grant; the
published policy promises an explicit yes. Recorded here so the next reader who
finds the switch narrower than some tag documentation assumes has an answer that
is not "someone tightened it."

## 2026-08-24 — Under a read-only lockdown the analytics counters keep counting; host automations do not fire

- **Decided by:** an agent, recorded in-repo at the time — **not** an owner decision. Stands until contradicted.
- **Scope:** packaging, billing
- **Evidence:** `87dd09687` (AGL-1627); `apps/docs/docs/staff-console/lockdown.md` → "The analytics beacon, which a read-only lock splits in half"

It belongs in a *packaging* log rather than a security one because those same
counters are the meter. `/api/billing/report-usage` reads the same
`hosts/{id}/analytics/{day}` documents that decide the **free plan's bandwidth
band** and arm the **abuse ceiling**. A lock that froze them would under-bill a
site that is still being served and quietly disarm a protection. The write half
— firing host automations from inside a route named "analytics" — is exactly
what a read-only lock is for, and it stops.

## 2026-08-23 — The site-member / lead abuse ceiling is platform-wide, **not** a plan dimension

- **Decided by:** the account owner, from four options — a flat, generous abuse ceiling. Alert-only was declined explicitly: detection without protection.
- **Scope:** packaging
- **Evidence:** `aa29892e5`, `e32a93ea1` (AGL-1529); `libs/aglyn/src/lib/app-utils/visitor-record-ceiling.ts`

`hosts/{hostId}/siteMembers` and `hosts/{hostId}/leads` are written by anonymous
visitors on a public site and were bounded by nothing — the per-(host, IP) rate
limiter fails soft and bounds the **rate**, not the total.

⛔ **Do not add it to `PLAN_ENTITLEMENTS`.** the reasoning has to survive into
the code: a platform-wide ceiling keeps *"unlimited member accounts on every
plan"* literally true, **because an abuse control is not something we sell**.
AGL-889's "unlimited on every plan" is a pricing promise and `/pricing` must stay
true under the Sept-1 lock. Same instrument already approved twice — AGL-1655
(forms) and AGL-2155 (bandwidth).

## 2026-08-21 — Agency's contacts overage rate is removed; its band is unlimited

- **Decided by:** the account owner — the band is unlimited, so the overage rate is dropped rather than left advertising a fee that cannot be charged
- **Scope:** pricing
- **Evidence:** Drive Pricing Decision Log, entry `2026-08-21`

Not an exception to the lock: an unlimited band has no "over", so the advertised
rate was unreachable and nobody was ever charged it. A false advertisement, not
a mis-charge. Full arithmetic in the Drive entry.

## 2026-08-20 — Lodging and service tax become merchant-settable, default off

- **Decided by:** the account owner (AGL-1969, AGL-2028)
- **Scope:** pricing, tax
- **Evidence:** Drive Pricing Decision Log, entry `2026-08-20`

The merchant sets the rate; Aglyn computes, records and stamps it, and the copy
says plainly that determining what they owe is theirs. Ships the mechanism
without Aglyn taking a tax position. **Default-off means no existing merchant's
charge changes**, so the Sept-1 lock holds.

## 2026-08-19 — The margin lock is lifted for exactly three leaks, and for nothing else

- **Decided by:** the account owner, selecting **all three** options — each leak is a path that sells something below what it costs to deliver, and the floor is set at break-even rather than at a chosen number
- **Scope:** pricing
- **Evidence:** AGL-2152, AGL-2111, AGL-2343; Drive Pricing Decision Log, three entries dated `2026-08-19`

The three: the physical-goods transaction fee (0% on a destination charge is a
loss, not a break-even), cash/folio POS tenders recording no fee (the fee
attaches to the **sale**, not the tender), and the absent marketplace listing
minimum (the fixed 30¢ component dominates a small order).

⚠️ This is a **narrow, explicit exception**. The standard set is * not
losing money* — derived from break-even arithmetic, not a round number. The
rest of the lock holds: visibility may change, **the charged price may not**.

## 2026-08-19 — The free tier hard-caps at three workspaces per person, with a staff-console control

- **Decided by:** the account owner — three per person, with a staff-console control to raise it. It serves the standing requirement that the free tier hard-caps so it always actually stays free.
- **Scope:** packaging
- **Evidence:** `81c432500` (AGL-2265)

The limit is **stored and staff-editable**, not a constant behind a redeploy.
Two traps this area has already hit: a create-time quota can be laundered (lower
the count, create, restore), and a loading default that answers as a real value.

## 2026-08-18 — The Sept-1 launch price set is LOCKED

- **Decided by:** the account owner — the whole set is locked as listed; the partial-lock and hold-the-republish alternatives were offered and declined
- **Scope:** pricing
- **Evidence:** Drive Pricing Decision Log, entry `2026-08-18`; the `LOCKED` pin in `tools/scripts/check-pricing-drift.mjs`; `apps/console/specs/published-pricing-table-parity.spec.ts`; AGL-1885

Figures live in the Drive entry, in the `LOCKED` pin, and on `/pricing`. They are
deliberately **not** restated here — a second copy of a price is the copy that
goes stale, which is why `check:pricing-drift` refuses one in `apps/docs` too.

Three riders that keep being rediscovered as if they were bugs:

1. **The boundary.** Tier *visibility* may change and how prominently a tier is
   shown may change. **What is charged may not.** That is the line the retention
   work (AGL-1859) runs inside.
2. **`/pricing` publishes TWO different per-GB-month prices, and both are
   correct.** `storagePerGbMonth` (metered infra pass-through,
   `apps/console/utils/usage-metering.ts`) and `extraDataGbMonthlyUsd` (the
   dataset storage add-on retail rate, `plan-entitlements.ts`) are different
   quantities and are indistinguishable from the page alone. ⛔ Neither is a
   drift to "fix". Confirm which constant you are holding before editing any
   per-GB figure anywhere.
3. **Figma frame `92:107` is the stale artifact, not the site.** It still carries
   the pre-correction metered rates, and its form-submission figure is **off by
   10×**. ⛔ The live page is right. An audit that treats Figma as ground truth
   and "corrects" the site would move a locked customer-facing price by an order
   of magnitude. Diff **layout** against Figma, never prices.

Also standing: `METERED_UNIT_RATES_USD` and `ORG_COGS_UNIT_RATES_USD` carry the
same three figures and must never drift apart; no grandfathering or price-lock
language may appear anywhere (ToS §§4.7 / 5.5 / 6.5); and any winback coupon is
`duration: once` or a short `repeating`, **never `forever`** (the AGL-1735
lesson, enforced by `assertBoundedWinbackCoupon`).

---

# Open decisions

Not decided. Listed here because each one is **blocked on the log existing** —
they are packaging or disclosure calls whose change-control legs could not be
described until there was somewhere to describe them. ⚠️ None of these may be
resolved by an agent; each needs the account owner.

### Entry scheduling: is it `scheduledPublishing`, or deliberately free?

**Screen and layout scheduling is entitlement-gated. Collection-entry scheduling
is not — on any path.** Verified 2026-08-24 (AGL-1859), and the read-time flip
re-verified independently for this entry:
`libs/tenant/runtime/src/lib/get-collection-content.ts:250` updates a due entry
to `status: 'published'` at render time, and the file contains no entitlement
check at all — it never loads the org, so it structurally cannot make one. The
console write (`content/page.tsx`) is a client-direct `updateDoc`, the Firestore
rules are role-only, and bundle import restores `publishAt` through a second,
separately-gated entry point (`app/api/_lib/site-export.ts`).

So a free org can schedule blog posts today and they will publish, while
`scheduledPublishing` is a paid entitlement. Closing it is an **entitlement**
change — this log's change-control rule applies in full — and it revokes a live
capability from orgs that may be relying on it, on the eve of a public beta.

⚠️ Trap for whoever closes it: `resolveOrgEntitlements(null)` resolves to **free**
defaults, so a gate on a read path that fails to load the org would silently stop
a paying customer's scheduled posts. The fail direction is closed, and that is a
content outage.

**The open question: does entry scheduling count as `scheduledPublishing`, or
is it a free capability on purpose?**

### The marketplace take rate is undisclosed on `/pricing`

`resolveMarketplaceFeePct` charges **20% on paid plans and 30% on Free**
(`libs/aglyn/src/lib/app-utils/plan-entitlements.ts:184`, `:257` … `:692`,
resolver at `:2391`). `release_marketplace` is on in production and commerce
ships launch day, and the page does not say it. A seller finds out at settlement.

Disclosure is besigner click-work on the `aglyn-marketing` host — publication-first,
not a repo change — plus a Drive Decision Log entry. **Blocked on the account
owner:** the copy, and whether the Free-plan 30% is disclosed as such.

### `/pricing` tier visibility — the republish itself

AGL-1859 §1's console half shipped (`e37e4e98b`: lower tiers collapse behind a
disclosure, upgrades stay one-click). The `/pricing` half is hand-authored
besigner content and no repo change can do it (AGL-2261). Until it happens
AGL-1885's post-republish reconciliation — the pass that reads the **live** page,
which is the only thing that proves what the edit produced — cannot run.

### The re-acceptance banner copy

Carried into AGL-1908's brief as a requirement: re-acceptance stays, but the
banner must not imply the user never agreed. ⚠️ **Recorded as a question, not a
decision** — no quote stands behind it, and the console's current no record of your acceptance copy is literally true pre-launch. Needs his read
before any wording moves, and any change is gdoc-first if it touches a legal page.

### Event Calendar packaging

`eventCalendar` is false on every plan including Advanced; only the add-on
enables it. Bundle it into Advanced, or keep it add-on-only? Open in the Drive
Source of Truth's alignment table; `/pricing` currently documents the behaviour
without pre-empting the call.
