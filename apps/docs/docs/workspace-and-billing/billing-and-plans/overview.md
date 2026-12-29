---
sidebar_position: 1
title: Billing & Plans
description: How Aglyn's tiers, entitlements, quotas, usage meters, and seat add-ons work.
---

# Billing & Plans

Your **plan** determines which features you can use and how much of each. Aglyn checks
**entitlements** (can you use a feature) and **quotas** (how much) throughout the product,
and shows **usage meters** so you always know where you stand.

![The Billing page's Plan section: the Navigation card with Plan, Usage, Invoices and Settings, beside the Current plan card with its subscription status, plan limits, and the Manage payment methods and Cancel subscription actions](/img/billing-and-plans/billing-page.png)

:::info Plan availability
Every site has a plan. There are four: **Free**, **Starter**, **Pro** and **Custom**.
Free and Starter are for one site; **Pro** is the full platform, and grows past its
included amounts through add-ons and metered usage; **Custom**, quoted for you, adds
white-label, single sign-on and a support commitment.
:::

:::note Plans retired in November 2026
**Business**, **Scale**, **Advanced** and **Agency** are no longer sold. Every feature
Business carried is now in Pro, and what Agency added on top of it, white-label among
it, is on Custom. The plan once labeled **Enterprise** is now called **Custom**; what it
includes has not changed.
:::

## The Billing page {#billing-page}

**Organization → Billing** is where your workspace's plan, usage, invoices and billing
details live, in four tabs: **Plan**, **Usage**, **Invoices** and **Settings**. Members
whose role carries **View billing** can read every tab; changing anything — the plan,
add-ons, caps, cards, the billing address — needs **Manage billing**. Owners and admins
have both.

### Current plan {#current-plan}

The **Current plan** card at the top of the **Plan** tab names your plan, the state of
its subscription and its price, with the plan's headline limits — sites, team seats and
campaign emails a month — beside it. Your full usage against every limit is on the
**Usage** tab.

With **Manage billing** the card also carries the plan's controls:

- **Update payment method**, in the card's header, replaces the card your subscription
  is charged to in one step, through Stripe's own form. It turns solid while a payment
  is failing, when it is the one thing on the page that matters.
- **Manage payment methods** opens the **Settings** tab, where every card on file is
  listed — see [Payment methods](#payment-methods).
- **Cancel subscription** opens a short dialog before anything changes — see
  [What the Cancel button actually opens](downgrading-and-canceling.md#the-cancel-dialog).
  Once a cancel is scheduled the same button reads **Resume subscription**.
- When a move to a lower plan is scheduled, a chip says which plan and on what date, and
  **Keep my current plan** undoes it — see
  [Changing your mind](downgrading-and-canceling.md#keep-my-current-plan).

A sentence under the limits says when the current period renews or ends, and any
[add-ons](add-ons.md) you hold are listed at the bottom.

### Ways to pay {#ways-to-pay}

Above the plan cards you choose how to pay for a paid plan:

| Way to pay | What you are charged | How long you are signed up for |
| --- | --- | --- |
| **Monthly** | The monthly price, each month | Month to month. Cancel any time |
| **Yearly** | The yearly price, once a year | The year you paid for |
| **Yearly, paid monthly** | The yearly price, split into 12 monthly payments | A **12-month commitment** |

#### Yearly, paid monthly {#yearly-paid-monthly}

**Yearly, paid monthly** is a third choice beside **Monthly** and **Yearly**, on
**Starter** and **Pro**.

You get the lower yearly price without paying for the year up front. In return you
agree to stay for 12 months:

- **Before you pay**, the confirmation spells out the 12 monthly payments and the date
  the term ends, and asks you to tick a box agreeing to it. Nothing is charged until
  you do.
- **Each month** your card is charged one payment. The **Current plan** card shows the
  next payment, the date your term runs to and how many payments are left.
- **If you cancel during the 12 months**, your plan does not stop that day. It stays on
  and keeps billing each month until the term ends, then it ends and is not renewed.
  See [Canceling a yearly plan paid monthly](downgrading-and-canceling.md#yearly-paid-monthly).
- **At the end of the 12 months** it renews for another 12, unless you cancel first.
- **If you already paid for a year up front**, you can still choose it. Choose
  **Yearly, paid monthly** above the plan cards, then **Pay monthly from** and the
  date on your current plan. Nothing is charged that day and nothing is refunded:
  the year you paid for runs to its end, and your monthly payments and the 12 months
  start on that date. Until then, **Keep my current plan** undoes it. Your plan never
  moves to monthly payments unless you choose it.
- **Moving up** a plan is allowed at any time. **Moving down** a plan, or switching to
  plain **Monthly**, waits until the last month of your term. Switching to **Yearly**
  (paid once) is allowed at any time.

Add-ons and metered usage on a yearly plan paid monthly are billed monthly at their
normal monthly prices, and you can remove an add-on the usual way.

### Locked features {#locked-features}

A feature your plan doesn't include stays on screen, turned off, with **Included from**
and the plan that has it, and an **Upgrade** link to the plans on this page; moving to
that plan turns it on, with nothing else to set up. A dashboard card from a higher plan
shows its name, what it does and the plan that includes it in place of the card itself.

### Billing links in emails {#billing-link}

A billing link in an email from Aglyn — a failed-payment notice, say — opens the
Billing page of your workspace, asking you to sign in first if you need to. Because
the link cannot know which workspace it is about, an account that belongs to one
workspace goes straight to its Billing page, and an account in several is asked to
**Choose a workspace** first.

If the account you signed in with belongs to no workspace, the page says so: the
invoice was most likely sent to a different email address than the one you used.

## Tiers & entitlements

:::tip Prices live on one page
Current prices — monthly, annual, transaction fees and per-unit overage rates —
are on **[aglyn.com/pricing](https://aglyn.com/pricing)**, and your own plan and
next invoice are in **Billing** in the console. This page explains how billing
WORKS; it deliberately does not restate the numbers, because a second copy is a
copy that goes stale.
:::

| Plan | What it is for |
|---|---|
| Free | One site to build and publish — no selling, no custom domain |
| Starter | One site with your own domain, a store, bookings, the CRM and the API, with the highest transaction fee |
| Pro | The full platform: unlimited pages, products, forms, workflows and dataset records, POS, video, recurring billing, members-only content, gift cards, A/B testing, multilingual sites, scheduled publishing, the API and webhooks |
| Custom | Everything in Pro, plus white-label, single sign-on, a dedicated support commitment, no transaction fee, and limits set by agreement |

**Pro grows by add-ons, not by changing plan.** It includes three sites and a set
amount of storage, bandwidth, team seats, collaborators, datasets, CRM records, email,
workflow runs, API requests and AI credits. Past any of them you buy more — an extra
site, seat or dataset from [Add-ons](add-ons.md) — or the extra usage is metered on
your invoice. There is no ceiling on how many seats, collaborators or datasets a Pro
workspace can add.

Transaction fees are Aglyn platform fees on the sales you take through your site —
storefront orders, recurring billing and paid bookings alike — separate from
Stripe's payment-processing fees, which Stripe bills to your own Stripe account. Pro's
are lower than Starter's, and Custom has none.

Every plan also includes an amount of monthly **traffic** — 2 GB on Free, more on each
paid plan, and on Custom whatever the agreement sets. Passing it is metered and
billed on Starter and Pro, and pauses the site until the start of next month on Free. See [Bandwidth](bandwidth.md) for the table and
for what a paused site shows a visitor.

Video, audio, file downloads and other media served from our servers count 1.6× toward bandwidth, because serving them costs more than serving pages. See [how usage is counted](bandwidth.md#how-usage-is-counted).

Each site also holds a number of [saved forms](../../content-and-data/forms/overview.md#saved-forms-per-site)
and [reusable components](../../building-sites/besigner/reusable-components.md): one of
each on Free, more on Starter, and no limit on Pro (components are unlimited from Starter up). The
limit applies when you create one, never to what a site already holds, so a site that
moves to a smaller plan keeps everything it built.

### The "Made with Aglyn" badge {#made-with-badge}

Published pages on the Free plan show a small **Made with Aglyn** badge; plans that
include badge removal drop it automatically, with nothing to switch on. Your site's
**Admin → Custom Domain** page says which your site shows, and which plan removes it.

### Links on a new Free site {#leaving-notice}

For a Free workspace's first 14 days, its sites send links and redirects to other
websites through a short "You're leaving" page on the site's own address first. The page
shows the full address the link goes to, says Aglyn doesn't operate that website and that
neither Aglyn nor your site will ever ask for a password there, and offers **Continue**
and **Go back**. Links to your own pages, your custom domain and Aglyn, and email and
phone links, open as usual, and search indexing is unaffected. The page stops appearing
as soon as the workspace is on a paid plan or 14 days old.

### A plan the Aglyn team set up for you {#plan-without-subscription}

Sometimes a workspace is on a paid plan with no subscription behind it. Most often the
Aglyn team built the workspace for you and put it on the plan you are evaluating, so you
can try every feature of it before you pay. The plan's card on the Billing page shows
**Current plan**, and says the workspace is on that plan with no subscription behind it.

When you are ready to keep it, choose **Start your *plan* subscription** on that card.
It runs the same checkout as any upgrade, and from then on the subscription is what
keeps the workspace on the plan. You can also pick a higher plan instead. Moving to a
lower plan still goes through us, because there is no subscription to move down from.

#### When the Aglyn team proposes a plan {#upgrade-proposal}

When the Aglyn team proposes a plan for your workspace, the owner gets an email, and
everyone who manages billing sees a card on the workspace's home and at the top of the
Billing page: **"*Workspace*'s Aglyn team proposed the *Plan* plan"**. A proposal can
include add-ons (such as Site Care or Aglyn AI), monthly or yearly billing, and a
promotion code, and the card names them. On the home, **Review the plan** opens Billing
with all of it selected. On Billing the plan is already priced under the card. Nothing is charged until you start the subscription yourself. The card
goes away once a subscription is live, or when the team withdraws the proposal. Other
members never see it.

If your workspace already subscribes, the team can propose a **change** instead: another
plan, or yearly instead of monthly billing, usually with a promotion code for it. The card
stays until your subscription is on the proposed plan and billing, and on the home **Review
the plan** opens Billing with the change selected. See [Changing plans with a promotion
code](#switch-with-a-code).

If the team built your site and handed the workspace to you, the plan comes with the
invitation: the email's button opens Billing, and once you accept the invitation you
land there with the plan and add-ons already chosen.

#### A website build fee {#build-fee}

When the Aglyn team builds your site for an agreed price, the proposal can carry a
**website build fee**, such as "Website build, $350 one time". The email and the card
name it on its own line. You pay it once, together with the first payment for your
plan: Billing adds it to the total due today, sales tax is worked out from your billing
address the same way it is for the plan, and the plan renews without it. The fee shows
on that first invoice as its own line. Once it is paid it no longer shows as due, and
nothing charges it again, even if you cancel and later subscribe again. If the team
withdraws the proposal, the fee goes with it.

### Custom {#enterprise}

**Custom**, the plan once labeled Enterprise, is the one plan you cannot buy from the
Billing page. It has no list price — the plan, term, and invoicing are agreed with us,
and we provision the organization directly. On top of everything in Pro it sets every
limit by agreement and adds [white-label](../white-label.md), a dedicated
[support commitment](../../enterprise/support-tiers.md), no transaction fee and **SAML /
OIDC single sign-on**, so your team signs in through your own identity provider.

To start a conversation, use the **Contact sales** button on the Custom card on your
Billing page. Once your organization is on Custom, plan changes go through us rather
than the self-serve upgrade and downgrade buttons.

#### Single sign-on and enforcement

Your people sign in through your identity provider. While SSO is on but **not enforced**,
any sign-in method someone already had — a password, a linked Google account — keeps
working, so nobody is locked out during rollout. New ones cannot be added: an account
governed by your IdP is not offered "Continue with Google".

**Turning on enforcement removes those other methods.** For every account in your
organization's identity tenant, we unlink every sign-in method that is not your IdP and
end that person's existing sessions, so access flows through your IdP from that moment —
including when you revoke it there. Affected people are notified in the console that their
sign-in methods changed.

Two things worth knowing before you ask us to switch it on:

- It applies to everyone in the tenant at once, and to anyone who joins afterwards.
- An account whose *only* sign-in method is not your IdP is left alone rather than
  stripped, because removing it would leave an account nobody could reach. Those are
  reported to us so they can be fixed rather than silently skipped.

Enforcement is switched on by us, at your request.

- Each tier maps to a set of **entitlements** and quota limits.
- The runtime enforces them with `checkEntitlement` and `checkQuota`, so gated features are
  consistent across the console and the live site.
- Entitlement follows the **subscription state**: organizations without a plan resolve as
  Free, and a canceled or unpaid subscription downgrades enforcement to Free until payment
  resumes (`past_due` keeps working as a grace period).
- Feature pages in these docs note the tier they require in a **Plan availability** callout.

## Usage meters

- The **billing page** shows meters for every quota — storage, bandwidth, datasets, seats,
  sends, CRM records (with the contacts, companies and deals beneath the total),
  one-to-one emails sent today, [AI assist credits](#assist-overage), workflow and action
  runs, and more — with redesigned plan cards. Workflow and action runs are one monthly
  allowance for the whole workspace, so every site's runs count against them.
- **Storage** is one allowance for the whole workspace too — see
  [storage overage](#storage-overage). **Storage (organization)** shows everything your
  workspace stores — every site's media library, the organization library, and the
  proofs and customer files on quotes and forms — out of that allowance, with how much of
  it the organization library holds. Under each site,
  **Storage on this site** lists what that site's library holds: its share of the one
  allowance, not a limit of its own. The **Metered usage estimate** counts the
  organization library in the same Storage line; it has no separate allowance.
- A **usage-cap banner** appears site-wide at 80% and 100% of a quota, with an upgrade link.
  Its storage warning is about the whole workspace's storage, and says what happens at the
  allowance on your plan: on a paid plan, extra storage is billed unless you set a
  [storage cap](#if-you-would-rather-uploads-stopped), with a link to **Billing → Usage**;
  on Free, new uploads stop until you free up space or upgrade.
- Org admins also get an in-app **notification** and an email when sites, pages on a site,
  storage, datasets, email sends, or [bandwidth](bandwidth.md) crosses 75%, 80%, 90% or 100%,
  so nobody has to be watching the console to find out. Only the highest step reached is
  sent — usage that jumps from 70% to 95% gets one 90% notice — and each is sent once per
  crossing: something your
  workspace has — sites, pages, datasets, stored files and data — is announced when it first
  reaches a threshold and again only if it drops below and reaches it again, and a monthly
  meter — email sends, runs, bandwidth, AI credits — once per threshold each month, because
  it starts from zero on the 1st. The storage message is about the workspace's one
  allowance — every site's media library and the organization library together — and
  says how much of it the organization library holds; there is no separate notice for the
  organization library. The storage and bandwidth messages differ by plan, because what
  happens next differs by plan: paid organizations are told the extra is billed (for
  storage, unless they set a [storage cap](#if-you-would-rather-uploads-stopped)); Free
  organizations are told new uploads stop when storage is full, and that the site will be
  paused when bandwidth is.
- The monthly email allowance caps **campaign sends**. Transactional mail — password
  resets, invites, order confirmations, booking reminders and workflow notifications — is
  counted toward your usage but is never blocked by the cap on a paid plan. Going over shows
  up as an overage on the usage rollup rather than as mail your customers never receive.
  Starter sends no campaigns, and instead includes **1,000 emails a month of everything it
  sends** — receipts, notices, workflow mail and one-to-one CRM email together; each
  1,000 past that is billed at the rate on [aglyn.com/pricing](https://aglyn.com/pricing),
  counted from **November 2026**. Earlier months are counted and shown, never charged.
- Free sends up to **300 emails a month** — form confirmations, notices and everything
  else your sites send. Sign-in links, email verification, invitations, password resets
  and security notices are never counted and always go out. Past 300, your sites' emails
  are not sent for the rest of the month and are not sent later; sending starts again on
  the 1st (UTC). **Billing → Usage** shows the count against the 300 and how many emails
  were not sent, and the owner is told as the month nears the limit and when it reaches
  it. Upgrading lifts the limit at once.
- Every plan also has a daily limit on the emails its sites send, as a guard against
  abuse (Free 200 a day, Starter 1,000). An email refused by it is not sent, the order,
  booking or form it belonged to never shows it as sent, and **Billing → Usage** counts
  it.
- On Starter, CRM records past the included amount are billed up to Pro's included
  amount; past that, new contacts, companies and deals are refused with a prompt to move
  to Pro, and every record you already have is kept. Pro has no such ceiling.
- Usage is rolled up with a **cost-plus estimate** for metered features.

### The Usage card {#usage-card}

The **Usage** card on **Billing → Usage** shows every quota on your plan as a meter —
sites, team seats, storage, bandwidth, CRM records, campaign emails and the rest — with
what you have used against what the plan includes. A meter near its limit is the cue to
tidy up, buy an [add-on](add-ons.md) or move to a larger plan; on a paid plan, storage
and bandwidth past the included amount are billed rather than refused, as the sections
below explain.

### Metered usage estimate {#metered-usage-estimate}

The **Metered usage estimate** card prices this month's usage so far, using the same
arithmetic as the invoice: only what goes past your plan's included amount is charged,
at our cost plus 30% after card fees. Each metered line shows what you used, what your
plan includes, and what the excess comes to; while you are inside the included amounts
it says no metered charges apply.

Metered charges settle on the same invoice as a monthly subscription. On an annual
subscription they accrue across the year and settle on the renewal invoice. On a plan
whose limits are included caps rather than meters, the card says there are no usage
charges.

### Usage history {#usage-history}

The **Usage history** card charts the last twelve months of your workspace's usage, one
bar per month, so you can tell whether this month is unusual. Switch between
**Metered charges**, **Page views**, **Form submissions**, **Storage** and **Contacts**
above the chart. The month in progress is drawn outlined, because it is still
accruing; the chart appears once there are two months to compare.

### Campaign sending pace {#campaign-sending-pace}

**Campaign emails (this hour, organization)** shows how many campaign emails your
workspace has sent this hour against the most it may send in an hour, so a very large
send is spread out rather than refused. It sits under the monthly
[campaign email allowance](../../marketing-and-automation/email-campaigns/overview.md#monthly-send-cap)
on the Usage card, with the time the hour resets and the most addresses one send can
reach. Transactional mail — receipts, invites, password resets — is never paced by it.

### Who is generating what {#who-is-generating-what}

Beneath the meters on **Billing → Usage**, a table lists each member's AI credits for
a month — their **share of the workspace's spend**, requests, and how often the
assistant refused them — dearest first, with the kinds of request they mostly made.
The month picker walks the last thirteen months; **Export CSV** hands the same month
to a spreadsheet, and the console refuses to save a file that arrived short.

Open a member from the table for their page, which splits the figure **by site and by
kind** for this month and last — so an agency or a multi-brand workspace can see which
client site's people are generating what. The organization **Team** page carries the
same month's credits as a sortable column, and each site's **Users** card shows what
its collaborators drew on that site alone.

The table requires the **View billing** permission. It names who drew from the pool and
how much; it makes no judgment about it, and it never shows a dollar figure — the
share is of the workspace's own credits.

### AI allotments {#ai-allotments}

Beneath that table, **AI allotments** gives a team member, a site collaborator on one
site, or a whole site a monthly share of the workspace's AI credits. A **hard** allotment
stops AI requests at the line; a **soft** one keeps them working and notifies the person
and the owners and admins at 75%, 80%, 90% and 100%. Select several members or sites to set one
allotment for all of them, or use **Same for every client site** to give every site the
same share. An allotment can also limit which models are used, and on Custom the
organization can restrict models for everyone.

An allotment is a share of the pool, never extra credits: the workspace's included credits
and its own stops are checked first. Seeing allotments requires **View billing**; changing
them requires **Manage billing**. See
[AI allotments, usage and model choice](../../ai/ai-allotments.md).

## Storage overage

Your plan includes one storage allowance for the whole workspace: 250 MB on Free, 2 GB
on Starter and 15 GB on Pro. It is not a limit on each site. Every site's media library,
the organization library, and the
[files kept with quotes and forms](#files-on-quotes-and-forms) draw on the same total, and a
site you add to your plan adds its share to it (2 GB on Starter, 5 GB on Pro). On Free,
uploads stop when the allowance is full. On a paid plan, going past it is **not** a wall:

- **Uploads keep working.** You are never stopped from adding files because you reached
  your included storage.
- **The extra storage is billed** on your monthly invoice at our infrastructure cost
  plus 30%, kept after card fees — the exact per-GB rate is on
  [the pricing page](https://aglyn.com/pricing) and in **Billing → Storage cap**.
- **We tell you before it happens.** You get an alert as you approach your included
  storage and another when you cross it, so the invoice is never the first you hear of
  it. See [usage meters](#usage-meters).

### If you would rather uploads stopped

Set a **monthly storage cap** on the **Storage cap** card under **Billing → Usage** when
you would rather new uploads stopped than pay for extra storage past a figure you choose.
This is optional and off unless you choose it. Once a month's storage overage would pass
the amount you set, new uploads are refused and you are never billed above that number.

You can change or remove the cap at any time, including while you are over your included
allowance. Nothing is ever deleted — a cap only affects *new* uploads, and removing one
takes effect immediately.

:::info Free plans are never billed for storage
On the Free plan there is no storage overage at all. Your included storage is a fixed
cap, shared the same way: your uploads stop when the workspace reaches it, wherever they
are going, nothing is metered, and no amount of usage produces a charge —
so there is nothing to cap and nothing to configure. Custom storage is a fixed
amount set by the agreement, with no overage either: uploads stop there. Files your
customers send are still taken; see below.
:::

### Files on quotes and forms {#files-on-quotes-and-forms}

The proofs you attach to a [quote](../../commerce-and-bookings/commerce/quotes-and-proofs.md#proofs),
the files your customer sends when they reject a proof with changes, and the files a
[File upload](../../content-and-data/forms/overview.md#file-upload) field takes count
toward your storage exactly as files in a media library do: the same allowance, the same
meter and alerts, and on a paid plan the same billing past it. Removing a proof, deleting a
quote or deleting a submission frees the space its files took.

A proof is your upload, so it stops where your other uploads stop: at a storage cap you
set, or on Free when the workspace is full. A file your **customer** sends is never turned
away because your storage is full, since they can't free space or change your plan. It is
kept and counted like the rest, and the storage alerts tell you when you're near or past
your allowance.

:::tip No surprise bills
Two things prevent one, and they work in different ways. The **alerts** at 75%, 80%, 90% and 100%
of your allowance mean nobody first learns about overage from an invoice. The optional
**cap** means anyone who wants a hard ceiling can have one, at a number they choose.
:::

## AI assist overage {#assist-overage}

Paid plans include a monthly band of **AI assist credits** — the **Aglyn Assist credits**
meter on the billing page shows how much of it this month's assistant use has drawn. The
included credits pay for every AI request, building included, and
[blocks of AI credits](add-ons.md#aglyn-ai) add credits on top; it is one pool, so everything
below applies to the widened band as a whole. What the
credits are spent on, and what each kind of request costs relative to the others, is
under [Aglyn AI](../../ai/overview.md#credits-and-caps). On a plan that sells credits
past the band, reaching it is not a wall:

- **The assistant keeps answering.** Nothing stops because you reached your included
  credits.
- **The extra credits are billed** on your monthly invoice, per 1,000 credits over the
  band, at your plan's rate — the exact figure is on
  [the pricing page](https://aglyn.com/pricing) and in **Billing → Usage → AI assist
  overage**.

### If you would rather the assistant stopped {#stop-ai-assist-at-the-included-band}

Turn on **Stop AI assist at the included band** in **Billing → Usage → AI assist
overage**. This is optional and off unless you choose it. Once it is on, the assistant
refuses once the included credits are used — the refusal names this switch and where it
lives — and you are never billed for AI assist. Turn it off at any time to keep going at
your plan's rate; either change takes effect on the next message. Changing it needs the
**Manage billing** permission.

### If you would rather it kept going, up to a figure you choose {#ai-overage-ceiling}

With the switch off, the same card offers a **monthly ceiling** on the extra credits you
will pay for: **Stop AI when this month's overage reaches** a dollar figure you type.
Once the month's overage — the extra credits priced at your plan's rate, exactly as the
invoice would price them — reaches that figure, the assistant stops for the rest of the
month, and the refusal names the ceiling and where to raise or remove it. It resets with
the month.

The ceiling and the switch are separate controls. The switch decides whether anything
past the band is sold at all; the ceiling bounds how much. With the switch on the
ceiling is never reached, because nothing past the band is sold. Setting, changing or
removing the ceiling needs the **Manage billing** permission, and a ceiling is never
applied unless you set one.

:::info Plans that sell no overage
Every paid plan includes AI assist credits and sells credits past them, so the switch
and the ceiling are on every paid billing page — Starter included, at the same rate as
Pro, with or without [blocks of AI credits](add-ons.md#aglyn-ai).

A workspace on a plan that sells no credits past its band — Custom, whose credits
are set by agreement, or a Free workspace — stops at the band on its own: the assistant
refuses there until next month or an upgrade, and **nothing is ever billed** for AI
assist. Neither the switch nor the ceiling is offered, because neither would change
anything.
:::

### Free workspaces {#free-ai-credits}

Every Free workspace includes **300 AI credits a month** — enough to generate a first
page or a few sections and see what the assistant does. The band is a hard stop: when it
is used, AI generation pauses until next month or an upgrade, and **nothing is ever
billed**. There is no overage on Free, so there is no switch or ceiling to set.

The 300 credits are yours as a person, not per workspace: if you own more than one Free
workspace, they share the allowance, and the meter on each workspace's billing page shows
that workspace's share of it. Members you invite to a Free workspace draw on that
workspace's credits, not on their own account. A few other limits apply only to Free
workspaces and only to AI generation — a daily cap on free requests, and a platform-wide
daily limit on free generation that, when reached, pauses it for every Free workspace until the next day (UTC).
Each one tells you what to do when it applies; none of them can produce a charge.

### Alerts on the way there {#ai-credit-alerts}

Workspace owners and admins are notified — in the console and by email — when the month's
AI assist use passes **75%**, **80%** and **90%** of the included credits, and again at
**100%** — each step once a month, and only the highest step reached. The 100% notice says what happens next for your plan: on a plan
that sells credits past the band, that the assistant keeps answering and the extra credits
are metered at your plan's rate unless you set a stop; on a plan that sells none, that the
assistant stops until next month or an upgrade. The same warning appears as a banner in
the console, with a link to **Billing → Usage**.

## Usage budget

A **usage budget** is a monthly amount you choose, plus the percentages of it you want to
hear about — the same shape as a Google Cloud billing budget. Set it in
**Billing → Monthly usage budget**.

- **It warns, it never limits.** Passing a budget sends a notification and an email.
  Nothing stops, no upload is refused, and your bill is unaffected. If you want usage to
  actually stop, that is the [storage cap](#storage-overage) or the
  [AI assist stop and ceiling](#assist-overage) above — different controls, deliberately
  kept separate.
- **You choose the alert points.** The default is **50%, 90% and 100%**; you can set your
  own, including percentages above 100 so a runaway month keeps speaking. Up to six.
- **One alert per percentage per month.** Crossing 50% tells you once, not once an hour.
  Climbing to the next percentage alerts again, and every percentage resets when the month
  does.
- **Both channels.** Alerts arrive in the console notification menu **and** by email to
  your workspace owners and admins, so you do not have to be signed in to find out.
- **The figure is the invoice's own.** Budget alerts quote the same metered total the
  billing page shows and the invoice charges — totalled once a day, so the first days of a
  month may show no total yet.

Changing the amount clears the alert history for the month, so a budget you lower starts
warning you against the new number straight away.

## Seats

- **Team seats** (workspace-wide) and per-site **collaborator seats** are metered and
  enforced per tier — seats cover the people who build and manage your sites.
- Buy **paid seat add-ons** to grow your team beyond the included seats —
  self-serve from [Billing → Add-ons](add-ons.md), alongside extra sites,
  datasets, POS registers, the Event Calendar, and
  [AI credits](add-ons.md#aglyn-ai). On Pro there is no ceiling on how many seats you
  add.
- **Site member accounts are not seats**: visitors who sign up to your published
  site are unlimited on every plan.
- **Aglyn staff take no seat**, whether they built the workspace or joined it to help.
  See [Aglyn staff on your team](../teams-and-roles/invite-teammates.md#aglyn-staff).

## CRM records {#crm-records}

Your **CRM** — the contacts captured from forms, member sign-ups, buyers and bookings,
and the companies and deals your team files beside them — is priced as one **CRM
records band**, not a hard cap. A record is a **contact, a company or a deal**; tasks,
logged activities, pipelines and custom fields are not counted.

- Each plan includes a band: Free 100, Starter 1,000 and Pro 10,000 records; on Custom
  the agreement sets it.
- On **Starter and Pro**, growing past the band never blocks or drops anything — extra
  records are **metered overage** on your monthly invoice, at a per-1,000 rate that is
  lower on Pro — see [pricing](https://aglyn.com/pricing) for the current rate on your
  plan, per extra 1,000 records per month.
- On **Free**, which includes no CRM, the band is a hard limit on capture: your sites
  keep up to **100 people** — contacts and the leads a form files, together — ready for
  the CRM when you upgrade. Past 100 a site adds no new person: the form entry is still
  saved under **Forms** and the visitor sees the normal confirmation, a new visitor keeps
  their member account and orders, and someone already kept is still updated, but no new
  contact or lead is made, and none is made later from the entries saved meanwhile.
  Everyone already kept stays. On **Billing → Usage** the band reads **Stored records
  (organization)**, and at the limit it says new people are not being added, that form
  entries are still saved under Forms, and that upgrading keeps adding people; the owner
  is also told as the count nears and reaches 100. The Free plan card names no CRM
  records.
- **The billed count is the size of your CRM at the end of the month**, not its size
  on any other day. The three collections are a running total rather than a monthly
  tally, so a month has to be charged on one moment in it, and that moment is the
  last daily reading taken before the month closes. Records added after a month ends
  belong to the new month; records deleted after it ends do not undo the month that
  already ran.
- On a plan with the CRM, the billing page's **CRM records (organization)** meter
  shows the total against your band, with the contacts, companies and deals it is made
  of beneath it.

### The CRM {#the-crm-suite}

The **CRM** is included from **Starter**, while the subscription is live: Leads,
Contacts, Companies, Deals, Tasks, Reports, Fields and Settings; working a lead — its
status, owner and notes, converting it and importing leads; adding a contact by hand,
importing a CSV, saved views, and every edit to a contact — profile, tags and notes,
owner, lifecycle stage, company, custom fields, tasks, deals, files, logged calls and
activities, one-to-one email and merges; the CSV exports on its lists and **Erase this
person** on a record; the two CRM cards on the site dashboard; the CRM steps in
automations; and the CRM's resources on the REST API.

**Free includes no part of the CRM**, and neither does a paid plan whose subscription
has ended. The **CRM** tab stays in the navigation: every section is drawn locked in the
CRM rail beside a notice that the CRM is not included in your current plan and is
included from Starter, with a **View plans** button, and a bare `…/crm` address shows
the same notice. Nothing in the CRM can be read or changed — not in the console, not
through its routes, and not over the REST API, where contacts, leads, companies, deals,
tasks, pipelines, activities and email templates refuse with `plan_required`.

Two things do not depend on the plan:

- **Capture.** Every form submission, sign-up, order or booking that carries an email
  address updates the person in Contacts, and a form files a lead only when its lead
  routing is on — the same on Free as on a paid plan. Those records are kept and count
  against the [band](#crm-records); on Free the CRM that shows them is locked, they stop
  growing at 100 people (leads included), and they are there when the plan includes it.
- **Privacy requests.** Members holding **Privacy requests**, which workspace owners and
  admins hold by default, export every contact and every lead the workspace holds, and
  erase a person by email address, from **Settings → Privacy**
  — see [Privacy requests](../signing-in-and-sessions.md#privacy-requests).

### One-to-one email {#one-to-one-email}

A **one-to-one email** is a message a teammate writes to one person from a CRM record
— **Send email** on a contact's, a lead's or a deal's page, described under
[Activities & the timeline](../../content-and-data/crm/activities.md#sending-an-email)
— as against a [campaign](../../marketing-and-automation/email-campaigns/overview.md),
which is one send over an audience, or the transactional mail your site sends on its
own. It is capped **per organization per day (UTC)**: Free 0, Starter 35, Pro 150; on
Custom the agreement sets it. The cap
is a pace rather than a meter: at the cap the send is refused — the dialog says so and
names the count — until the day turns over, and nothing is ever billed for it. An
email an automation sends is metered as usage and does not count against the cap.
Every send still counts toward your organization's email usage like any other
message. On plans that have the cap, the billing page shows
**One-to-one emails (today)** against it.

## Organization data

- **Datasets are organization-scoped**: counts and storage meter against your
  organization, not individual sites.
- Each paid plan includes a number of datasets and an included **data storage** size
  (Starter 512 MB, Pro 2 GB; on Custom the agreement sets both).
- Extra datasets are a monthly **[add-on](add-ons.md)**, with no ceiling on how many a
  Pro workspace adds; storage beyond the included size is **metered overage**, billed
  per GB-month on your monthly invoice.
- **Records per dataset** are capped on Starter and unlimited on Pro.
- **The billed size is what you were storing at the end of the month**, on the same
  basis as the audience band above: the last daily reading taken before the month
  closes. Clearing datasets after a month has ended lowers the next invoice, not the
  one for the month that just finished.

## API access

The **customer REST API** is included on **Starter, Pro and Custom** — mint scoped API
keys and call the versioned `/v1` endpoints from anywhere. Requests are **metered per
organization**, and the plans differ in how much they allow:

| | Starter | Pro | Custom |
|---|---|---|---|
| Included requests / month | 500 | 1,500 | Set by your agreement |
| Past the included requests | Metered per additional 1,000 | Metered per additional 1,000 | — |
| Monthly ceiling | 20,000 requests, then refused until the month turns | None | Set by your agreement |
| Requests per minute, whole workspace | 120 | 600 | Set by your agreement |
| Requests per minute, per key | 120 | 120 | 120 |
| Webhooks and Zapier hooks | Not included | Included | Included |

- Requests past the included quota **keep working** and bill as metered overage on your
  monthly invoice. On Starter they stop at the monthly ceiling: the API answers `429`
  until the next calendar month (UTC). Pro has no ceiling.
- The workspace limit counts every key together, so adding keys doesn't add capacity
  past it. See [Rate limits & usage](/api/rate-limits).
- On any plan, a workspace that can't be billed for overage — no active subscription,
  or a 100% discount on the whole bill — stops at its included requests.
- The billing page shows an **API requests** meter, and the usage-cap banner warns at 80%
  and 100% of the included quota.
- Only requests that pass authentication and the rate limits are counted — rejected calls
  (bad key, wrong plan, rate-limited, past the ceiling) are never billed.

### Connected apps {#connected-apps}

**Connected apps** lists every app that was connected to the workspace by signing in
instead of with an API key, such as an AI assistant. To connect one, add Aglyn in the app,
sign in when it asks, pick one or more workspaces and choose **View only** or **View and make
changes**. Each row shows who connected it, when it was last used and its access, and
**Disconnect** ends its access at once. A connected app's requests count toward the same
API requests meter as your keys.

## Payments

Billing runs through **Stripe**. Paid features (commerce, bookings, campaigns) share the
same Stripe integration.

Your billing details live on the **Billing** page in the console, one card per thing you
might want to change. Each card saves on its own, so editing your address never touches
your tax ID and vice versa.

### Paying an outstanding invoice {#outstanding}

If a payment fails, the invoice stays **open** and the **Outstanding** card — on both the
**Plan** and **Invoices** tabs of the Billing page — shows it with a **Pay now** button.

- **It works even if the subscription has already been canceled.** Dunning cancels
  subscriptions after enough failed retries; the invoice is still owed and still
  payable, and paying it does not require a plan.
- **Your bank may ask you to confirm the payment.** That step is your bank's, not
  ours, and it appears for the same reason it does anywhere else.
- **We do not mark it paid because the button worked.** The invoice updates when
  Stripe confirms the money arrived, so what you see is the settled state rather
  than an optimistic one.
- The amount is the amount the invoice was issued for. Tax on an invoice is fixed
  when it is issued and is never recalculated later.

### What a plan will cost {#plan-total}

Before you subscribe, the Billing page quotes the plan you are looking at with tax
included, taken from Stripe's own invoice preview rather than worked out here.

- **A total is only shown as final once tax has been calculated**, which needs your
  billing address. Until then the page says so rather than showing a total that
  quietly leaves tax out.
- **A zero tax is explained**, because a zero has several meanings: reverse charge
  applies and you account for the tax under your own registration; your account is
  registered as tax-exempt; or nothing is charged in your location.
- **Promotion codes are applied here.** An invalid or expired code is refused
  immediately, with the reason — not at the moment you are charged.

#### What you will pay {#what-you-will-pay}

The **What you will pay** card appears on the **Plan** tab once you pick a plan to move
to, and quotes that plan's total for the billing interval you chose: with tax, straight
from Stripe, once your billing address is on file, and before tax until then. With
**Manage billing** you can enter a promotion code on the card and see it applied before
you confirm.

When you arrive from a link the Aglyn team gave you (a QR code at an event, or the
button in a handoff email), the card comes first on the page with everything the link
chose, and only that:

- the plan, with **Yearly** and **Monthly** to switch between;
- each add-on the link named. Site Care and the Event Calendar are switches you can turn
  off. Extra seats, datasets, extra sites, POS registers and blocks of AI credits are
  counts you can change;
- the promotion code, already applied.

- a website build fee, if the team set one, as its own line marked **one time**. See [A
  website build fee](#build-fee).

Whatever you change, the total changes with it. A build fee is part of **Total today**
and is charged only with this first payment; the confirmation names it and says what
the plan renews at without it. Until your billing address is on file, the card shows
the **Total before tax**; with an address, it shows Stripe's total with tax. The button in the card's header shows the total,
and pressing it pays with the card on file. If you have no card or billing address yet,
it asks for them first. An add-on your plan does not include, or a code that has
expired, is left off with a one-line note instead of an error.

#### Changing plans with a promotion code {#switch-with-a-code}

If your workspace already subscribes and a link or a proposal from the Aglyn team names
another plan with a promotion code, the **What you will pay** card shows the change and
its code, and its header button reads **Switch to *plan***. Before anything is charged,
the confirmation shows what the switch costs today with the code applied, what the code
takes off and for how long, and, if your subscription has a discount now, that the code
takes its place. Confirming switches the plan and applies the code together; on an
upgrade that charges you now, both apply once the payment goes through.

- **The code replaces your current discount.** A subscription carries one discount at a
  time from a switch, so the discount you had on the old plan ends with it.
- **A code is for a move up**, or for moving from monthly to yearly billing. A move down
  takes effect at the end of the billing period, keeps the discount you have, and is
  made without a code.
- **A code for another plan is refused**, with the plan it is for, and you are offered
  the switch without it at the price shown.
- Add-ons are not changed by the switch; add them from **Plan add-ons** afterwards.

If the link also chose a domain name for your site, the card shows it with its
first-year and renewal price. After you pay, you go to your site's **Custom Domain**
page with the name filled in, and you buy it there yourself: you enter your contact
details and accept the registration terms. Where buying domains is not available yet,
the card says so, and your site starts on its free address.

### Billing history {#billing-history}

The **Billing history** table on the **Invoices** tab lists every invoice Stripe has
issued your workspace — its number, date, status and amount — with links to view it,
download the PDF and open the receipt. Stripe lists invoices newest first; **Load older
invoices** reaches further back, and the filters above the table narrow what is shown.
Marketplace purchases paid from your card on file are listed here too, each named after
what was bought.

A refunded invoice says so. Its status reads **Refunded**, or **Partly refunded** with
the amount returned, and each refund has its own row under the invoice: the refund date,
the amount as a negative, and a **Refund receipt** link. The invoice row keeps its PDF and
the payment's **Receipt**, so you can download both the payment and the refund.

### Billing email {#billing-email}

**Invoices are sent to the billing email**, along with receipts and — the one that
matters most — the notices we send when a card fails and a subscription is about to
lapse.

- It is **not the same field as your organization's contact email**. The contact email is
  the workspace's public-facing address; it appears on your marketplace profile. The
  billing email is where the money mail goes, and most teams want that to be an
  accounting inbox rather than a published one.
- Until you subscribe, invoices go to the address on the account that signed up. Once
  you are on a paid plan you can send them somewhere else.

### Payment methods {#payment-methods}

The cards your subscription and any usage overage are charged to.

- **Add new card** opens **Stripe's own form**. Card numbers are typed into Stripe and
  go to Stripe — they never reach Aglyn's servers or logs, which is also why the form
  looks like Stripe's rather than ours.
- The **default** method is the one your next renewal charges. Changing it here updates
  the subscription as well as the customer record, so the change applies to the next
  invoice rather than only to one-off charges.
- **You cannot remove the last card while a subscription renews against it.** Doing so
  would not cancel anything — it would make the renewal fail weeks later, with a dunning
  email as the first sign. Add a replacement first, or cancel the subscription if that
  is what you meant.
- Wallets and Link appear here too, identified by email rather than by a card number.

### Billing address {#billing-address}

The address Aglyn issues **your** invoices to, and the address sales tax on your Aglyn
subscription is calculated from.

- **This page is where you edit it.** It also appears, read-only, on **Settings →
  Profile**, which links back here. One address, one place to change it.
- **It is not your payout address.** Money that flows *out* to you from marketplace or
  storefront sales is keyed by the identity Stripe holds for your Stripe account,
  which you set up on **Products → Payments** for store sales and under
  **Marketplace → Payouts** for plugin sales.
- **It is not your storefront's tax origin either.** Sales tax on orders *your* buyers
  place is calculated from the origin set per site in **Products → Taxes**.
- **It can be replaced but not emptied.** A workspace with no billing address cannot have
  tax calculated at all, so clearing the form is refused rather than obeyed; an
  addressless invoice in front of a tax authority is a worse outcome than a stale one.
- Changing it affects your **next** invoice. Invoices already issued are never re-rated.

#### On your workspace profile {#billing-address-on-profile}

**Settings → Profile** shows your billing address read-only, beside the workspace's
other details; change it on **Billing → Settings**. If the address your invoices are
issued from ever differs from the one shown, the card warns you, and saving the address
again on the billing page brings the two back in step.

### Tax IDs {#tax-ids}

A business tax ID — VAT, ABN, GST, EIN and the rest — printed on the invoices we issue
you.

- Choose the **type** and enter the value. The type is country-specific and decides how
  the number is printed and how a tax authority reads it, so the picker is searchable:
  type your country, the abbreviation, or the code your accountant gave you.
- The list of types is **Stripe's own** and is refreshed with the Stripe library, so a
  jurisdiction Stripe adds shows up without waiting on us.
- **Stripe validates the number** against the rules for the type you picked, and if it
  refuses you will see Stripe's own explanation of the format it expected. We do not
  second-guess it — a check of ours would eventually refuse a number that is perfectly
  valid.
- Some types are verified asynchronously; a number still being checked, or one that came
  back unverified, says so beside itself rather than looking accepted.
- Removing a tax ID stops it appearing on **future** invoices. Invoices already issued
  are unchanged — a finalized invoice is a record, not a document that gets edited.

### Sales tax {#sales-tax}

**Plan prices are quoted before tax.** Where Aglyn has a tax collection obligation,
sales tax is added on top at checkout and on every renewal, and appears as its own
line on the invoice.

- **Tax is calculated from the billing address on your workspace**, not from your
  card's country and not from your personal address. It is computed automatically at
  the moment each invoice is created, so moving your workspace changes the tax on
  your *next* invoice rather than re-rating past ones.
- **A workspace with no billing address cannot have tax calculated at all**, which is
  why the address can be replaced but not emptied — see the address bullets below.
- **Adding a business tax ID** (VAT, ABN, EIN and the like) puts it on the invoice.
  That's what makes an invoice usable for reclaiming tax or handing to an accountant,
  and in some jurisdictions it changes who accounts for the tax. Checkout collects one
  at purchase; the [Tax IDs](#tax-ids) card is where you add, change or remove one
  afterwards.
- **Every invoice states the tax separately** from the amount charged, so the figure
  you reclaim is never one you have to back out of a total yourself. Invoice PDFs and
  receipts are on the Billing page's **Billing history** table.
- **Marketplace plugin purchases** are taxed the same way, and **Aglyn collects and
  remits that tax as the marketplace provider** — the plugin's publisher does not
  charge you tax separately, and you should not receive two tax charges for one
  plugin purchase. If you ever do, that's a bug worth reporting.

Sales tax on **your own** storefront's sales to **your** customers is a separate
charge from the tax on your Aglyn invoice, and it is allocated by Terms of
Service §10.7. A store that sells on its own Stripe account owns the tax on its
sales: it calculates, collects, files and remits it, with its own rates or with
Stripe Tax on its own Stripe account. For a store that set up payments earlier on
a platform-managed account, Aglyn acts as a **marketplace facilitator** for
storefront sales, so where applicable law gives Aglyn a collection obligation
Aglyn calculates, collects and remits that tax itself — added on top at checkout,
and never transferred to the store's connected payment account. Flat rates you
configure yourself (lodging, service and similar) stay yours to set and to remit.
See [Shipping &amp; taxes](../../commerce-and-bookings/commerce/overview.md#shipping--taxes).

### Platform fees

Sales you take through your site carry a **platform fee**, separate from Stripe's
processing fee. It is lower on Pro than on Starter: Pro takes nothing on physical
goods, and Custom takes nothing at all:

| Plan | Physical goods | Digital goods, recurring billing & bookings |
|---|---|---|
| Starter | 1% | 3% |
| Pro | 0% | 1% |
| Custom | 0% | 0% |

**Recurring billing** (subscriptions and paid memberships), paid access to
**members-only content**, and **bookings** bill at the digital rate — the fee is
taken from each sale automatically as a Stripe application fee, on one-time sales
and recurring member subscriptions alike. A paid booking is a service sale and sits on
that same digital line rather than carrying a rate of its own; see
[Bookings](../../commerce-and-bookings/bookings/overview.md#payments-and-fees).
Selling requires a paid plan with commerce.

**Card processing is billed by Stripe to your own Stripe account.** Your store
sells on a Stripe account of its own, so Stripe charges its card processing there, at
Stripe's standard pricing for your account, along with Stripe Tax if you use it. Neither is
part of Aglyn's fee and neither passes through Aglyn. The platform fee in the table
is the whole of what Aglyn takes from a sale, and Custom takes nothing. The same
holds online and at the register: storefront orders, bookings, quotes, invoices,
memberships, card readers and Tap to Pay.

- **Refunds** come out of your Stripe balance, and Aglyn returns its platform fee
  on the refunded share.
- **Disputes** are answered in your own Stripe Dashboard, and Stripe's dispute fee
  is billed to your Stripe account.
- **Payouts** go from Stripe to your bank on the schedule set in your Stripe
  account.

See [Who charges what](../../commerce-and-bookings/commerce/overview.md#who-charges-what).

:::note Stores that set up payments earlier
A store that set up payments before stores got their own Stripe account keeps the
platform-managed (Stripe Express) account it was given, and its sales work as they
always have. The kind of account can't be changed once it is created. On that kind:

- **Stripe's processing cost is passed through at cost**, on every tier, alongside
  the platform fee above. On a one-time sale it is a cents amount inside the
  application fee. On a recurring membership it is folded into the fee percentage,
  because a Stripe subscription accepts only a percentage: the fixed
  per-transaction part becomes a share of the recurring price, rounded up to two
  decimals, so a $10-a-month membership carries a higher percentage than a
  $100-a-month one. The platform take itself does not move, and Custom still
  takes 0%.
- **Card processing is 2.9% + 30¢ on every sale**, online or on a card reader.
  What Stripe charges to pay you out (0.25% + 25¢ a payout), and 0.5% where Stripe
  Tax works out the tax, come out of the platform fee. Where the platform fee is
  smaller than those (a 0% fee, or a small sale), the fee on that sale is what
  Stripe charges instead, never more.
:::

No checkout offers buy-now-pay-later (Klarna, Afterpay or Affirm), on either kind
of account. See
[payment methods](../../commerce-and-bookings/commerce/overview.md#payment-methods).

**At the register, cash, gift cards and store credit carry no platform fee.** Card
and charge-to-room payments carry the same rate as an online sale. Card payments have
the fee taken from the sale in Stripe; a room charge has no card payment to take it
from, so its fee is added to your next monthly invoice as a usage line. Cash is yours in full,
the fee on a gift card is charged when the card is sold, not again when it is spent,
and store credit is value you gave your customer. A split sale charges the fee only on
its card and room-charge parts, and tips carry no platform fee. See
[POS &amp; reservations](../../commerce-and-bookings/commerce/pos-and-reservations.md#platform-fees-at-the-register).

- **Annual billing** — a toggle on the plan cards; annual billing is the discounted
  headline price (annual billing costs less per month than month-to-month; the two
  figures for your plan are on [pricing](https://aglyn.com/pricing)).
- **Plan switches** on an active subscription apply in place (no second checkout), and
  show you what's due before you confirm. **Upgrades** charge the **prorated**
  difference for the rest of the period when you confirm, and apply as soon as that
  payment goes through. **Downgrades** take effect at the
  **end of the current period** and preview **$0 due today** plus the effective date —
  see [when each change takes effect](./downgrading-and-canceling.md#when-changes-take-effect).
  A move up can carry a promotion code; see [Changing plans with a promotion
  code](#switch-with-a-code).
- **Cancel any time** — the subscription runs to the end of the paid period; a warning
  chip shows the end date and you can resume before it hits. Cancel opens a short
  dialog that may offer you a smaller plan or a time-boxed discount first;
  [what the Cancel button actually opens](./downgrading-and-canceling.md#the-cancel-dialog)
  walks through every step of it.
- **Invoices & receipts** — the billing page's **Billing history** table lists every
  invoice with its date, status, and amount. Each row links to the **Stripe-hosted
  invoice** (View), a **PDF download** of the invoice, and the payment **Receipt** once
  it's paid — everything you need for expense reports and bookkeeping. Older invoices
  load on demand. **Filters** in the table's toolbar narrows it by **Status** (**is**
  one of Open, Paid, Uncollectible or Void), by **Invoice** number (**equals** the whole
  number), or by **Date** (**is**, **is after**, **is on or after**, **is before** or **is
  on or before** a day), and **Search** finds a whole invoice number or a
  Stripe invoice ID (`in_…`). Filters and search are asked of Stripe itself, so they
  reach your whole billing history, not only the invoices on screen. The Invoice filter
  and the search both look up a number, so with the filter set the search is named above
  the table and not applied. A just-issued invoice can take a minute to be found by its
  number. See [Filter and search a list](../../getting-started/console-tour.md#filter-and-search).
- **Changing your billing address** — edit it under **Billing → Settings**. It is
  the workspace's address, kept separate from the personal address on your own
  Manage Account page: the workspace's is what appears on invoices, and yours is
  visible only to you and to Aglyn staff. Saving pushes the change to the payment
  processor, so a workspace that moves gets the new address on its *next*
  invoice rather than keeping the one captured at signup. **Settings → Profile**
  shows the same address without letting you edit it there — a tax input with
  two forms behind it is a form that silently undoes the other one.
- **Clearing the address does not remove it from your invoices.** An invoice with
  no address on it cannot have tax calculated, so emptying those fields is not
  treated as an instruction to strip the address from your billing account — the
  one already on file keeps being used. When the two differ, **Settings → Profile**
  says so, and the same warning appears if a change ever fails to reach the
  payment processor. To *replace* the address, enter the new one under
  **Billing → Settings** and save; there is no supported way to leave a paying
  workspace with no billing address at all.
- **Billing details at checkout** — checkout asks for a **billing address**, a
  **phone number**, and optionally a **business tax ID** (VAT, ABN, EIN and the like).
  The address and tax ID appear on the invoice, which is what makes it usable for
  reclaiming tax or filing it with an accountant. Previously an address was collected
  only when the card happened to require one, and the phone and tax ID never were.
- **Update payment method**, at the top of the **Current plan** card, opens Stripe's own
  add-a-payment-method step and brings you back to Billing when it is saved. The new
  method becomes the one your subscription is charged to, including the retries of a
  payment that failed. It works even after a subscription lapses.
- **Manage payment methods** goes to [Payment methods](#payment-methods) under
  **Billing → Settings**, where you add and remove cards and choose the default.
- If a payment fails, the console shows a **past-due banner** while Stripe retries;
  access continues while you fix the card, and entitlements only downgrade if the
  subscription dies.
- **What happens after a failed payment.** Stripe retries the charge automatically,
  several times over a period of weeks. Your plan keeps working throughout — a
  past-due banner appears in the console, and nothing is switched off while the
  retries are still running. If every retry fails, the subscription ends and the
  workspace moves to **Free**; the console notifies the workspace's owners and admins
  when that happens. **Paying the outstanding invoice at any point beforehand
  restores the plan with no further action**, and you can update your card at any
  time with **Update payment method** on the Billing page, which keeps working even
  after a subscription lapses. The failed-payment email and the past-due banner both
  link straight to it.
- **A shortcut straight to billing: `app.aglyn.com/billing`.** It doesn't name a
  workspace, so it's safe to bookmark or to follow from an email. Sign in and it
  takes you to your workspace's Billing page; if you manage several, it asks which
  one. It keeps working while a workspace is past due or suspended for non-payment —
  a lock over an unpaid bill must never be the thing that stops you paying it.
- **We don't quote you an exact number of retries or days**, and that is deliberate.
  The retry schedule is a Stripe-side setting rather than something Aglyn controls or
  can read back, so any specific figure we printed here would be one we could not
  guarantee. If you need the exact schedule for your account, the invoice in your
  Stripe billing portal shows the next scheduled attempt.

## Related

- [Add-ons](add-ons.md)
- [Teams, roles & membership](../teams-and-roles/overview.md)
- [Analytics](../../marketing-and-automation/analytics/overview.md)
