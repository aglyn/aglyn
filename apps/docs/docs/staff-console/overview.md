---
sidebar_position: 1
title: Staff Console (internal)
description: Aglyn-staff tools for managing organizations, entitlements, users, and audits.
---

# Staff Console (internal)

:::warning Aglyn staff only
This area documents internal tools available to **Aglyn staff** with a staff claim. It's
not accessible to regular host owners.
:::

The **staff console** is where Aglyn operators manage the platform and support customer organizations.

## Runbooks — read these before you need them {#runbooks}

Every doc below is written to be followed under pressure, which is exactly when
nobody has time to find it. Until AGL-2141 this index linked none of them, while
two of them told the reader to pre-read a third.

| When | Runbook |
| -- | -- |
| A customer wrote in | **[Support triage](support-triage.md)** — priority ladder, the billing answers, and every escalation route out of a ticket |
| The site is down or degraded | [Incident response](https://github.com/aglyn/aglyn/blob/main/docs/INCIDENT_RESPONSE.md) · [Platform health board](platform-health.md) |
| Personal data may have left | [Breach notification](https://github.com/aglyn/aglyn/blob/main/docs/BREACH_NOTIFICATION.md) |
| Someone reported abuse, DMCA or CSAM | [Abuse reports](abuse-reports.md) |
| An asset or a whole org has to be shut off | [Lockdown](lockdown.md) — feature locks, read-only mode, org suspension, and the [asset quarantine runbook](lockdown.md#quarantine-keys) |
| Data has to be restored | [Disaster recovery](https://github.com/aglyn/aglyn/blob/main/docs/DISASTER_RECOVERY.md) |
| A DSAR or erasure arrived | [Privacy requests](https://github.com/aglyn/aglyn/blob/main/docs/PRIVACY_REQUESTS.md) |

![The staff organizations directory](/img/staff-console/admin-orgs.png)

![The staff Audit Log: the Admin actions table with its Action, Scope, Target, Who (then), When, Why, Action group, Target type and Site columns, under the table's Columns, Filters, Export and Search controls](/img/staff-console/admin-audit.png)

![The Password card on a user's staff detail page, offering a reset email or a directly
set password](/img/staff-console/admin-user-password.png)

## What's there

### Staff overview {#staff-overview}

Platform metrics, the newest organizations, purchases, and
per-org usage; plus search. The **MRR estimate** counts only organizations with a
live Stripe subscription — staff plan overrides, comped accounts, and canceled or
unpaid subscriptions contribute $0, and annual plans count at their per-month
equivalent rather than the month-to-month price. The tile shows how many
organizations are billing and how many are comped, so a paid plan that bills
nothing never inflates the headline. "Comped" counts organizations holding a
[staff comp](#plan-comps), and paid plans stored with no subscription at all. It
does not count a canceled subscription whose stored plan still names a paid tier:
that is churn, and the organization resolves as Free.

The tiles across the top of the overview, one heading each:

#### Organizations {#staff-overview-organizations}

The total number of organizations on the platform — one per customer workspace,
whatever its plan. Open **Organizations** to list and manage them.

#### Signups (30d) {#staff-overview-signups}

How many organizations were created in the last 30 days. It counts workspaces, not
people: one account that opens two workspaces counts twice.

#### Sites {#staff-overview-sites}

Every site across every organization, published and draft alike. Open **Sites** to
list them and reach a site's staff page.

#### Users {#staff-overview-users}

The total number of user accounts across every sign-in pool — the same directory the
**Users** page lists, one per person. A **+** after the figure means the count
stopped before the end of the directory.

#### MRR estimate {#staff-overview-mrr}

Monthly recurring revenue from organizations with a live Stripe subscription; use
**Break this down** to open [Revenue](revenue.md), which sets it beside settled cash.
Staff plan overrides, comped and canceled organizations contribute $0, annual plans
count at their per-month equivalent, and the caption says how many organizations are
billing and how many are comped.

#### Newest organizations {#staff-overview-newest-orgs}

The most recently created organizations, newest first, each with its plan and the
day it was created. Open **Organizations** to find one and manage it.

### [Support queue](support-queue.md) {#support-queue}

Every organization's support tickets in one
triage list: filter by open/closed (across the whole queue, a page at a time),
reply as Aglyn staff, close or reopen.

### Plugin reviews & realm trust {#plugin-reviews}

The marketplace review queue, plus a
**Listed plugins — realm trust** table for granting or revoking
[realm trust](../developers/plugins/guides/realm-bundles.md#granting-trust-staff)
per version. The search box finds a plugin by the start of a word of its name, and the status menu
narrows every section to **Submitted**, **In review**, **Listed**, **Verified** or
**Taken down**; both answer over every plugin listing, not a first batch, and each
section pages at its foot.
Rejecting a version is a **verdict, not a kill**: it stops new installs, but a
site already pinned to those bytes keeps running them. Where that has happened
the review panel says so and offers **Stop this version**, the per-version kill
switch — every site pinned to it renders a placeholder on the next load, and
the rest of the listing's versions are untouched. **Taking the listing down**
is the wider hammer: it stops *every* version, including the approved one
customers are using. Restoring a listing clears only what the takedown did, so
a version stopped separately stays stopped.

#### Site starters {#plugin-reviews-site-starters}

A site starter is a whole site someone creates by picking it, so a starter a
publisher submits waits here until it is listed. The **Site starters awaiting
review** card lists them newest first, each with its publisher, how many pages
it has, its price and the day it was submitted. The search box and the status
menu cover starters too: pick **Listed**, **Rejected** or **Taken down** to see
those starters instead of the ones waiting. A listed starter stays listed when
its publisher publishes it again, so a chip on its row names the newer version
and the one that was reviewed.

![The Site starters awaiting review card in the staff review queue, listing a submitted starter with its publisher, pages, price, submitted date and Submitted status](/img/staff-console/review-queue-starters.png)

Opening a starter shows what a site created from it gets, one card at a time.

#### Starter status {#plugin-review-starter-status}

The **Status** card says where a starter stands, which version it is on, what it
costs and who published it. It warns when the publisher has not accepted the
current Marketplace Publisher Agreement, and when a version was published after
the one that was last reviewed.

#### Starter overview {#plugin-review-starter-overview}

The **Overview** card shows the starter's picture, description, category and
style.

#### Starter pages {#plugin-review-starter-pages}

The **Pages** card lists every page with its address, or **Not published**. Each
published page links to the same page on the site it was published from, as that
site is now.

#### Starter theme {#plugin-review-starter-theme}

The **Theme** card shows a built-in theme with its base theme, fonts and brand
colors in light and in dark, or the site's own full theme.

#### Starter review checklist {#plugin-review-starter-checklist}

Every checklist item is required before **List in marketplace** is available.
A tick counts for the version it was made on, so publishing the starter again
starts the list over.

| Item | What it means |
| -- | -- |
| **Opened every page on the site it was published from** | Each page in the Pages card opens, looks finished, and works without anything a new site will not have. The link under the item opens that site's staff page. |
| **Every page's words and images are the publisher's to publish; nothing bound to another site's data** | Photos, logos and copy are copied into every site created from it, so they have to be the publisher's own or licensed for that use. Nothing may present another business's name, address or details as the new site's. |
| **The theme reads in light and dark** | A site shows each visitor the scheme their device asks for. Check the brand colors in the Theme card, then the pages with your device in light mode and again in dark. |
| **Publisher is identifiable and contactable** | The same check a plugin gets. |
| **Listing does not misrepresent or disparage Aglyn's plans or pricing** | The same check a plugin gets. |

#### Starter review verdict {#plugin-review-starter-verdict}

**List in marketplace** lets anyone creating a site choose the starter, and tells
its publisher. **Reject** takes one of a starter's own reasons and an optional
comment (required for **Other**). The publisher is told the reason and what to
do about it, and publishing the starter again sends it back here. Neither
verdict changes a site already created from the starter.

#### Starter versions {#plugin-review-starter-versions}

The **Versions** card lists each version with the day it was published and how
many pages it has. **Read this version** shows an older one.

#### Starter danger zone {#plugin-review-starter-danger-zone}

**Take down** takes the starter out of the marketplace and refuses every new
site from it, while each site created from it keeps its own copy.

### Organization management {#organizations-admin}

Audited plan and entitlement overrides, suspension,
and GDPR-erasure flags, per organization. The directory is listed server-side with
the Admin SDK (so it shows *every* org, not the subset client rules would return),
newest first, 10 per page by default (25 or 50 from the page-size menu).

Click the **Organization** header to sort A to Z, then Z to A, and the **Created**
header to switch between newest and oldest first. The sort orders the whole
directory, not just the page on screen. **Plan**, **Subscription** and **Site limit**
do not sort: an organization that never had a plan or a subscription stores neither,
and sorting on either would leave it out of the list. **AI spend (month)** sorts
the page on screen by this month's figures.

#### Usage level {#usage-level}

Every account, organization and site carries a **usage level**: how much it actually
uses Aglyn, as someone on staff judged it after looking. It starts as **Not reviewed**;
picking any other level marks it reviewed and records who set it and when.

| Level | Means |
| -- | -- |
| Not reviewed | Nobody on staff has looked yet. |
| Trying it out | Signed up and looked around; little or nothing of their own built. |
| Building | Putting their own content in; not live or not used yet. |
| Live and using it | Published their own site and using it for their business. |
| Power user | Runs their business on Aglyn: several sites, daily use, or selling through it. |

Set it from the **Usage level** column on the Users, Organizations and Sites lists (pick
a level in the row), or from the **Usage level** card on each one's detail page. On a
site's page the card can also set its organization and that organization's owner, and
on an organization's page its owner; both boxes are ticked by default. Setting one of
those along with the site only ever raises it: marking a site *Building* leaves a
*Power user* organization alone. Every change is in the audit log.

Each list can be filtered by **Usage level** (*is*, or *is any of*), across the whole
list rather than the page on screen, so *Not reviewed* is the queue still to look at.
Customers never see their level.

#### Account usage level {#usage-level-account}

The **Usage level** card on an account's staff page records how much that person uses
Aglyn. Pick a level from the card's menu; it saves at once and shows when it was last set.

#### Organization usage level {#usage-level-organization}

The **Usage level** card on an organization's staff page records how much that workspace
uses Aglyn. Pick a level from the card's menu. Leave **Also set the workspace owner** ticked
to raise the owner's own level to match; it never lowers a higher one.

#### Site usage level {#usage-level-site}

The **Usage level** card on a site's staff page records how much that site is used. Pick a
level from the card's menu. Leave **Also set its workspace** and **Also set the workspace
owner** ticked to raise those to match; neither is ever lowered.

#### Filter the directory {#filter-the-directory}

The grid's toolbar filters and searches the whole directory, not the page on screen.
**Filters** offers **Organization** (*contains* a word, or *is* the whole name),
**Org slug** (*is*), **Org ID** (*is*, or *is any of*), **Owner UID** (*is*, or *is any
of*), **Created** (on, after, or before a day), and four pickers: **Stored plan** (the
plan written on the org, which is not always the plan it reads as — the Plan column
shows both when they differ), **Billing status** (the Stripe subscription status
mirrored onto the org), **[Usage level](#usage-level)** and **Suspended** (*Suspended* shows only organizations whose
suspension is in force, *Not suspended* leaves them out). A timed suspension counts
until its end time and not after, the same as the red **suspended** chip. **Search** matches the start of any word in the name, using the
first word you type, and says so when you type more than one.

Every filter you set and the search apply together, each on its own field, and the
chips above the grid show them all. The list keeps the sort you chose, except
while **Created** is filtered, when it runs by Created (newest first unless you chose
oldest first), and a note above the grid says so. Some combinations cannot
be asked of one query, and the list says so above the grid rather than applying them
to part of it: Organization *contains* together with a search (the filter is shown as
"is not applied: cannot be combined with the search — clear the search to use it"),
*is any of* filters holding more than thirty values between them, and a filter it
cannot answer at all. A filter that is not applied is named, with its
reason, and the rest still narrow the list. See [Filter and search a list](../getting-started/console-tour.md#filter-and-search) for the toolbar itself.

#### Organization detail {#organization-detail}

An organization's staff page lists its **Sites** with the same row menu as the
Sites list — visit the live site, open its preview, open the site's page — and,
below the cards, **Emails sent** across its sites, then the
[Email campaigns](#staff-org-email) and [Organization
automations](#staff-automations) cards when those plugins are installed.
**Transfer organization ownership** is under **Edit organization**, and asks
for a confirmation before it hands the organization over. Beside it, **Hand off**
invites an address to take the organization over and proposes its plan in the same
step, and **Ask to upgrade** proposes a plan to an owner who already has the
workspace; see [Build a site for a client](#build-for-a-client). The **Bundle checkout
link** card makes a link or QR code that opens the owner's Billing page with the
bundle chosen; see [Bundle checkout link](#bundle-link). The **Members** card marks a
staff member's row **staff · no seat**, and the seat usage in **Effective
entitlements** counts managers the way the seat gates do, never staff and never
site collaborators.

#### Organization email campaigns {#staff-org-email}

The **Email campaigns** card, from the Marketing plugin, has two tabs, each
paged in id order:

- **Sends** — every campaign send: its subject and site, status (and **held for
  review** when the outbound screen stopped it), how many were sent, opened,
  clicked and bounced, and when. **View message** shows the stored message in a
  frame that runs no scripts and loads nothing; **Open design preview** opens
  the design it was composed from, in a new tab.
- **Campaigns** — the campaign containers, the sites each runs on, and its
  window.

#### Free workspace limit {#free-workspace-limit}

How many **free** workspaces one account may hold, on a card at the top of the
organizations page. Every free quota in the product — sites, media, bandwidth,
Assist messages, form submissions, contacts — is counted per workspace, so
without this ceiling one account multiplies the whole free allowance by however
many workspaces it opens. The default is **three**.

What is counted is free workspaces the account **owns now or created**. Three
consequences worth knowing before you answer a ticket about it:

- **Paid workspaces do not count.** An agency or consultant whose workspaces
  are paid is unaffected at any number. A workspace whose subscription lapses
  becomes free again and counts again.
- **Being invited to somebody else's workspace never counts.** A contractor on
  ten client rosters owns none of them.
- **Handing a workspace to another account does not free a slot**, because the
  creator is recorded separately from the owner. That is deliberate: otherwise
  "transfer it to an alt account, create another, take it back" would be a way
  round the ceiling. Deleting a workspace *does* free a slot — the allowance it
  was consuming went with it.

Changing the number needs the **super** staff role and is audited with a
before, an after and a typed reason. It takes effect within fifteen seconds
across the platform and needs no deploy. **Lowering it never removes anybody's
workspaces**: an account already over the new number keeps every one and simply
cannot create another. Staff creating a workspace on a customer's behalf are
exempt from the ceiling entirely.

A person who hits it sees the number, and is told to upgrade one, delete one,
or ask us — so "support raised it for this account" is a real answer. Today
that is done by raising the platform number; there is no per-account override.

#### First-party hosts {#first-party-hosts}

The hosts the platform serves itself, on **Staff → Platform settings**. The
first-touch capture treats a visit between two of them as one visit, so only a
site that is not ours can be where a sign-up started, and it runs only on a host
listed here. Most of the list is built from configuration (the workspace domain
and every subdomain of it, and the console, docs and home addresses); add a
surface the configuration cannot name — a forum, a status page, another domain —
here. Changing it needs the **super** staff role and a reason, and is audited.
See [Adding a first-party surface](first-party-surfaces.md).

### Entitlement editor {#entitlement-editor}

Full override editor for an organization's entitlements,
its plan, and per-organization release flags. Every override needs a **reason**
chosen from a fixed list (negotiated contract, support remediation, early access,
correction, sales trial, or *other* — which requires a note). The reason and note
are written onto the audit row beside the before/after and shown wherever that row
is: the audit log, the organization's own page, and the acting staff account's
trail. The log is append-only, so a reason not given at the time cannot be added
afterwards. The reason is checked by the **server** that performs the override,
not only by the dialog, so a request without one is refused rather than applied.
The database now refuses a plan, entitlement or release-flag change made any
other way, so that server is the *only* route an override can take and the
reason cannot be skipped by going around the console.
Changing an organization's release flags needs the **super** staff role; plan and
entitlement changes are open to **billing** staff as well.
**Clearing an override removes it.** Emptying a quota field, or setting a feature
or release flag back to *Inherit*, deletes that override on save and hands the
organization back to its plan default — one at a time, so the overrides you leave
in place are untouched. **`0` is not empty**: a quota of zero is a real override,
a cap of none (a comped 0% fee, an organization held to no POS registers), and it
is kept. A quota field that cannot be read as a number of 0 or more refuses the
save rather than being ignored.
The override and its audit row are saved **together** — either both land or
neither does. Read the message on a failure rather than assuming: it says
*"nothing was written … safe to retry"* when the server refused the change, and
says the outcome is **not known** when the request never got an answer (a dropped
connection, a gateway error). In that second case, check the organization and the
audit log before saving again — saving blind would record a before-state that is
already overridden.

#### Plans and staff comps {#plan-comps}

The editor opens on the plan as it **resolves**, not only as it is stored:
**Effective** beside **Stored**, the subscription's status (marked **dead** when
it is canceled, unpaid or incomplete), and any **comp**, followed by one sentence
saying what decides the plan. Those can disagree. A customer who canceled can
still store the plan they paid for, and that stored plan gives them nothing: the
organization resolves as **Free**.

What saving a plan does depends on the subscription:

- **Live subscription** (active, trialing, past due). The subscription decides
  the plan. The **Stored plan** select writes the stored plan as it always did,
  and the next subscription event from Stripe rewrites it. You can't grant a
  comp while a subscription is live; the server refuses one.
- **Dead or no subscription.** A plan chosen in **Comp plan** is saved as a
  **staff comp**. The comp takes effect at once and records the plan, your
  reason and note, your uid and the time on the same audit row as the rest of
  the override. The stored plan is left as Stripe last wrote it. Changing the
  stored plan directly is refused here, because on a dead subscription the
  change would do nothing. The exception is an organization that never
  subscribed and had a plan stored directly before comps existed: you can clear
  that plan, which returns it to Free.

Once a comp plan is chosen, **Comp caps** sets how the comp holds the
organization's bands:

- **Capped** (the default). Every band is a hard limit at the comp plan's
  figure, because nothing is sold past it: no AI credit overage, no metered
  storage or bandwidth, no CRM, API, dataset-storage or email overage. A comped
  site can hit the bandwidth cap the way a Free site does. To raise one band,
  type a higher figure into its **Quota overrides** field. The empty field
  shows the figure the comp caps it at, and the figure you type becomes its
  hard limit. A band showing **∞** has no cap on that plan.
- **Uncapped**, for an internal workspace. While the comp is in force, every
  band and quota reads as unlimited, whatever the plan or a quota override
  says. Overrides stay stored and apply again if the comp is capped or
  removed. The three fee percentages are prices, not caps, and still apply.
  The platform's own safeguards still apply too: the bandwidth and form
  submission abuse ceilings, the per-site caps on webhooks, actions and
  collection entries, email send pacing, the AI assistant's monthly message
  cap, an operator's AI spend ceiling, and staff pauses and suspensions.

Choosing **Uncapped** or **Capped** on a standing comp changes the comp: it is
saved with your reason, recorded on the audit row, and the comp's grant is
stamped with you and the time. **Remove the comp on save** removes the comp and
its caps setting together, and the organization's own bands apply again.

A comp **bills nothing**, capped or uncapped:

- **Nothing is sold past a band.** A capped comp stops at its bands, and an
  uncapped comp has none to sell past.
- **Stripe never sees it.** It is never charged, never invoiced, never counted
  as a card on file, and never counted as MRR. On the staff overview and the
  revenue page it counts as **comped**.
- **Old purchases don't come back.** Add-ons bought on the subscription that
  ended still don't count.

A comp lasts until it is removed, with one exception. A comp granted with the
reason **Sales trial or proof of concept** is removed by the platform the moment
the organization's subscription goes live, with an audit row
(`org.subscriptionStarted.settle`) and an activity entry that say why, so a trial
cannot hand the tier back for free if the customer later cancels. Any other comp
stays: the live subscription outranks it, it shows as **dormant**, and if that
subscription ends the comp applies again, so remove it when it should end. Only
**Remove the comp on save** removes one by hand. A save that doesn't mention the
comp, such as a quota edit or an older console tab, leaves it exactly as stored.
The success message quotes the server's account of what took effect, for
example *"Pro comp granted. Effective plan: Free → Pro."* or *"Uncapped
Enterprise comp granted."* A plan change, or lifting or restoring a comp's
caps, also refreshes the organization's published pages, so a Free-tier badge
or a paused site clears without waiting for the cache.

The organizations list and the organization's summary card show the effective
plan, a **stored:** chip when it differs from the stored plan, and a **comp:**
chip that says **uncapped** and **dormant** where they apply. The override
dialog's comp chip does the same, and the organization's AI card says when an
uncapped comp is why the workspace has no AI credit band.

### Build a site for a client {#build-for-a-client}

How staff build a site for a prospect and hand it over. No seat override is needed
at any step: staff take none of a workspace's seats.

1. **Create the workspace and comp it, in one step.** Sign in with your staff
   account and create a workspace for the client from the workspace chooser. Below
   the name and address, staff see a **Build for a client** switch. Turn it on,
   leave **Comp plan** on the tier you are selling (Starter unless you change it)
   and **Reason** on **Sales trial or proof of concept**, and write the note: the
   client, the event or the deal, so the comp can be traced later. The note is
   required. **Create for the client** then makes the workspace already comped,
   capped at that tier's limits, with the comp's row in the [Audit Log](#audit-log)
   exactly as if you had granted it from the [entitlement editor](#plan-comps).
   Staff are not held to the [free workspace limit](#free-workspace-limit), and your
   owner row is marked **staff · no seat**, so the workspace's one Free team seat
   stays free. A customer never sees the switch, and the server refuses the comp
   from anyone without the staff role.
2. **Build the site on one screen.** Creating the workspace with the switch on opens
   **Build for a client**, a single screen made for a phone held at a booth or on a
   doorstep. Its steps run top to bottom, and each finished step shows its answer
   under its name. See [The client build screen](#client-build-screen) below.
3. **Hand it over and propose the plan, in one step.** On the client build screen's
   last step, the organization's page or the site's **Ownership** card, choose
   **Hand off**. Enter the client's email,
   choose whether you **Stay on as an admin after the handoff** or **Leave after the
   handoff**, and pick the bundle: the plan, its add-ons (Site Care is on to start;
   every add-on the plan sells is offered, such as Aglyn AI, the Event Calendar, extra
   sites and POS registers, and one the plan does not include, like POS registers on
   Starter, shows disabled with the plan it needs), the **Aglyn AI tier** when Aglyn AI
   is on, **Yearly** or **Monthly**, and an optional coupon code and note.
   For a workspace made with **Build for a client**, the dialog opens on what the
   build recorded: its plan, Site Care, monthly billing, and the domain from its
   Domain step. Change any of it before you send.
   **Website build fee** is optional: the amount you agreed with the client for the
   build, from $1 to $50,000, and the line they see (**Website build** unless you name
   it, for example "E-commerce website build"). It starts empty, including for a
   workspace made with **Build for a client**. **What the owner sees** under it shows the
   bundle and the fee as the owner will read them. The client pays the fee once, with
   their first payment for the plan: it is added to that first invoice, taxed under
   the same tax code as Site Care and Charge for work, with sales tax from their
   billing address, and the plan renews without it. When it is paid, the proposal and
   every bundle link for the workspace record it as paid, and it is never charged
   again. If the workspace already has an open **Charge for work** quote (quoted or
   accepted, not invoiced), the dialog warns you and names it. If it is the same build,
   withdraw that quote so the client is not billed twice.
   **Hand off and propose** sends one invitation and records the proposal together,
   so a refused invitation leaves no proposal behind. The client's email carries a
   link to Billing with the bundle chosen. When they sign in, or sign up, with that
   address they take the workspace over with nothing to accept, and land on Billing,
   one tap from paid. The invitation reserves no seat. A workspace that already pays
   for a plan is handed off without a proposal.
4. **Standing in front of the owner?** The **Hand off** dialog's header has **Copy
   bundle link** and **QR**: show the QR on your screen and the owner scans it with
   their phone. See [Bundle checkout link](#bundle-link).
5. **Ask to upgrade** is for an owner who already has the workspace: pick the same
   bundle, a **Website build fee** if one is owed, and a note if you like. The owner gets an email, and the workspace's
   billing managers see a card on the workspace's home and on Billing with the
   bundle preselected. **Change proposal** opens the same dialog on what is stored and
   saves it with no email: the owner sees the changed bundle on Billing the next time it
   loads, and the button in the email they already have opens it too. It works before the
   invited owner accepts and after they have taken the workspace over, until they
   subscribe; after that the plan is changed from Billing. Turn on **Email the current
   owner about the change** only if you want an email to go out. Use it to correct a
   proposal rather than withdrawing and proposing again, which emails the owner a second
   time.
   **Withdraw proposal** takes it back. A workspace that already
   subscribes can be asked to **change**: another plan, or another billing cadence,
   usually with a coupon for the switch. Its email and card say to switch rather than
   to subscribe, the card stands until the subscription is on the proposed plan and
   cadence, and the coupon replaces the workspace's current discount when they switch.
   Proposing the plan and cadence it already has is refused. See [Changing plans with
   a promotion code](../workspace-and-billing/billing-and-plans/overview.md#switch-with-a-code).
   A build fee is never added to a workspace that already pays, because there is no
   first invoice left to carry it: the dialog says *This workspace already pays; bill the
   build with Charge for work*, and the server refuses one from the hand-off, the
   proposal and the bundle link alike. Bill that build from the organization's
   [Charge for work](support-triage.md#site-care-projects) card instead. Withdrawing
   a proposal withdraws its build fee too.
6. **The owner subscribes from Billing.** The **What you will pay** card comes first,
   with the bundle, the build fee as its own **one time** line, and the total due today
   with tax; its **Pay** button pays with the card on file and
   asks for a card and billing address first if there are none. The comped tier's
   card in the plan grid still offers **Start your *plan* subscription**.
7. **It cleans up after itself.** When the subscription goes live, the proposal and
   the sales-trial comp are removed, each with an audit row. A comp granted for any
   other reason stays dormant until you remove it.

#### The client build screen {#client-build-screen}

The screen a build for a client opens on. It is saved as you go, so a reload, or
a second phone signed in to the same staff account, opens at the first step not
yet finished. Only staff can open it.

1. **Business details.** The business name, what they do, the towns they serve,
   the owner's phone and email, their hours, and the business in the owner's own
   words. The phone and email are where the preview goes, and the site shows them
   as how to get in touch. They stay with the build, which only staff can read,
   until the owner joins.
2. **Domain.** Choose **Use the free address for now**, **They already have a
   domain** and type it, or, where domain registration is set up, **Find a domain
   to buy**: search, then **Pick** one of the names found, with its first-year and
   renewal price. Nothing is bought here. The owner buys the domain on their own
   phone after they subscribe, from the hand-off, with their own details. Where
   registration is not set up, the search choice is not shown and the other two
   still work. A domain can be added any time later from Setup.
3. **Site and photos.** **Create the site** makes it now, empty, on the comped plan,
   with the address filled in from the business name. It doesn't ask for a logo or a
   favicon as **Create site** does: the site is the owner's, so theirs go in under
   **Setup** once you have them. A QR code then appears: the
   owner scans it with their phone camera and picks their photos, with no sign-in.
   The count of photos received updates on its own. **Continue** when they are in,
   or **Continue without photos**. See
   [Photos from a phone](../content-and-data/media/overview.md#photo-link).
4. **Build with AI.** **Open the guided start** opens Aglyn AI's guided start on its
   review, already filled in from the details: the phone, email, towns served and
   hours appear as its own answers. Hours given with am or pm, such as Mon–Fri
   8am–5pm, fill its opening hours; any other wording reaches the AI as written,
   and you can set the hours on the review. Check it with the owner, then plan
   the site; it builds and publishes the site in a few minutes. When the workspace
   cannot run the guided start, the step says what it needs, with a link to the
   organization's staff page where AI can be added to the comp, and **Use the
   starter site** gives the site the starter instead.
5. **Send the preview.** The button waits until the site is published, and says
   what it is waiting on. Then **Text and email the preview** sends the owner the
   link by text and by email, naming who it is from and the address the site will
   live at. Where texting is not set up, it goes by email only, and the result says
   what each channel came to. The step also shows what the hand-off will propose:
   the comped plan with Site Care, billed monthly, and the domain picked in step 2
   with its price. **Hand off** is on the same step.

Sending the preview writes a row to the [Audit Log](#audit-log) naming the
workspace and the site, without the owner's phone or email. To keep a lost phone
from being used to send texts, the domain search allows a few dozen searches a
minute per staff account and the preview can be sent a handful of times an hour
per workspace.

A non-staff owner on a plan with no free team seat cannot hand off and stay on: the
handoff is refused when it is sent and points them to **Leave after the handoff**,
because staying would add a second manager the plan does not include. Revoking
someone's staff role takes the **no seat** mark off their rows and pending invites,
so they take a seat like anyone else from then on.

#### Bundle checkout link {#bundle-link}

The **Bundle checkout link** card on an organization's page, and the header of the
**Hand off** dialog, make a link to the owner's Billing page with the plan, add-ons,
billing interval and coupon already chosen. **Copy bundle link** copies it; **QR**
shows it as a QR code for the owner to scan with their phone. Each press makes a new
link for that one workspace, which works for 24 hours and is recorded in the
[Audit Log](#audit-log) as a bundle checkout link made by you. For a workspace made
with **Build for a client**, the card starts on the same bundle as the **Hand off**
dialog, so the QR you show matches what the hand-off proposes. When the owner already
has a domain, the card says so under the domain fields: connect it with them on the
site's **Custom Domain** page, since the link carries no domain to buy.

- **Choose the Aglyn AI tier.** Turning on **Aglyn AI** shows an **Aglyn AI tier** field
  beside it, listing every tier with its price and the credits it adds a month. It starts
  on the tier matched to the plan (Spark on Starter, Boost on Pro, up to Studio on
  Agency), and the link, the QR and the hand-off carry the tier you pick. The owner's Billing page opens on that tier, and they can
  change it or turn Aglyn AI off before paying.
- **Coupons are applied, never created here.** Make the code on the staff Coupons page
  first, then type it in. An expired or unknown code is left off on the owner's page
  with a note.
- **A domain (optional).** Search the name with the owner on the site's **Custom
  Domain** page, then enter it, its first-year and renewal prices, and the site it is
  for. The owner's Billing page shows it as its own line, and after paying they buy it
  on the Custom Domain page themselves, with their own contact details and their own
  acceptance of the registration terms. The price is checked again at purchase. Where
  buying domains is not available yet, the domain fields are disabled with the reason.
- **One purchase without the waiting period.** Buying a domain normally waits for a
  paid invoice at least 72 hours old. A link you make stands in for that wait for one
  domain purchase in that workspace within its 24 hours, because you met the owner and
  your name is on the audit row. The brand-lookalike check and the per-workspace limits
  still apply.
- **A website build fee (optional).** The same **Website build fee** field as the
  **Hand off** dialog, with **What the owner sees** under it. The link, the QR and the
  QR's summary carry the fee, and the owner's Billing page adds it to the total due
  today as a one-time line. The fee does not lapse with the link's 24 hours: it is owed
  until it is paid, and paying it from any link marks the fee on every link for that
  workspace, and on its proposal, as paid. The same warning about an open **Charge for
  work** quote appears here.
- A workspace that already has a live subscription gets no link: it changes plans
  from Billing.

The warning works the other way too. On the organization's **Charge for work** card,
**Send invoice** on a Charge for work project warns you when the proposal or a bundle
link already carries a build fee, paid or not, so the same build is not invoiced twice.
It is a warning, not a refusal, because the project may be for other work.

### Site management {#sites-admin}

**Sites** lists every site on the platform, across every organization, read
server-side with the Admin SDK so it shows sites you are not a member of. Each
row names the site and its subdomain, the **Organization** it belongs to (a link
to that organization's staff page), the organization's **Owner**, the custom
domain, how many pages it publishes, when it was created and when it was last
updated (each with its time, so sites from the same day read in order). Clicking
a row opens the site's staff page.

The row menu holds the ways out of the list:

- **Visit live site** opens the site's public address in a new tab — its custom
  domain when it has one, otherwise its platform subdomain.
- **Site details** opens the site's staff page.
- **Preview home page** opens the site's home page as its draft renders, in a
  new tab, without joining the site or impersonating anyone. For a site with no
  published home page it is unavailable and says so under its name; open the
  site to preview any other page.
- **Organization details** and **Owner details** go to the staff pages for the
  organization and its owner.

#### Filter the site list {#filter-the-site-list}

The grid's toolbar filters and searches every site, not the page on screen.
**Filters** offers **Site** (*is* the whole name), **Subdomain** (*is*), **Custom
domain** (connected or none), **Custom domain address** (*is*), **Suspended**
(*Suspended* shows only sites taken down by staff, *Not suspended* leaves them out;
a timed takedown counts until its end time, as the **suspended** chip does), **Org
ID** (*is*, or *is any of*), **Site ID** (*is*, or *is any of*) and **Created** (on,
after, or before a day). A site whose organization is suspended is filtered by
its own takedown only: filter the organizations list to find those. **Search** matches the start of any word of the site's name, its
subdomain or its custom domain, so `bakery` finds `harbor-bakery.com`.

The list runs newest created first, across every page. Click **Site**, **Created**
or **Last updated** to order every site by that column instead; **Site**, oldest
**Created** and **Last updated** order the whole list only with no filter or
search on, and fall back to newest created first, with a note, while one is.
**Organization**, **Owner**, **Custom domain** and **Status** sort the page on
screen, and say so. A filter one query cannot hold alongside the rest is named above
the grid with its reason and not applied. Organization name and owner are not
filters because a site does not store them: filter by **Org ID**, or open the
organization, whose page lists its sites.

#### Site detail {#site-detail}

A site's staff page opens from its row in **Sites**, or from the **Sites** card
on its organization's page. The header carries **Visit live site** and **Open
preview** (the home page's draft, in a new tab), and a menu to the organization
and its owner. Below them:

- **Site** — the live address, the subdomain (retargeting it needs the **super**
  staff role and is audited), and whether the site is published, suspended or in
  maintenance.
- **Ownership** — the organization and its owner, each a link to its staff page,
  with organization ownership transfer and, for super staff, [moving the site to
  another organization](#site-transfer).
- **Usage**, **Custom domain**, **Settings snapshot** and the site's **Activity**
  log.
- **Content** — see below.

#### Site ownership {#site-ownership}

A site belongs to an organization, and the organization has one owner. The
**Ownership** card names both and can **transfer organization ownership** to
another member of the organization, after a confirmation. It is the same
transfer the owner makes from Settings › Ownership: the new owner takes over
billing and every site of the organization, and the previous owner stays on as
an admin. A transfer that would lock the organization out of its own single
sign-on is refused, with the reason shown.

The same card carries **Hand off** and **Ask to upgrade**, the steps of
[Build a site for a client](#build-for-a-client).

#### Move a site to another organization {#site-transfer}

Super staff can move a site to a different organization from its **Ownership**
card: pick the destination by name or paste its org ID, then **Review**. The
review shows what the move would do before anything happens, and **Move site**
needs a reason, which is recorded on the audit row. Both organizations' activity
logs and the site's own record the move, attributed to staff.

**What moves with the site:** everything under the site — pages, layouts,
components, templates, forms and their submissions, collections, site members,
orders. Its access list becomes the new organization's roster: the old
organization's members lose access, and the new one's gain it on their usual
terms. A dedicated sending domain moves too, with its sending reputation and
click tracking.

**What stays with the old organization:**

- **Media** in the old organization's library. The site keeps showing it, because
  pages reference it by address, but only the old organization can manage it —
  deleting a file there removes it from this site. The review says how many
  files this affects. A file the old organization shares with **all sites except
  some** is the exception: it stops showing on the site once the site moves,
  because the site is no longer one of the old organization's sites, and the
  review counts those files apart. A link to one pasted into custom HTML or CSS
  may keep loading.
- Records the site made for the old organization: CRM contacts and leads,
  datasets, lists, and its **campaign send history**, which names the old
  organization's lists and consent.
- POS register and collaborator seats assigned to the site return to the old
  organization's pool.

**What refuses a move**, each with the reason shown:

- the site is in a **consent group**, or a group change naming it is running —
  remove it from the group first, since the other sites read its opt-outs;
- the destination is at its **site limit** — raise the limit, or tick the
  override, which is recorded;
- the site has a **dedicated sending domain** and the destination's plan cannot
  hold one — release the domain from the site first;
- a **campaign send** made as the site is still scheduled or sending — let it
  finish or cancel it.

The review also warns when the destination does not enable a plugin the site
uses (its blocks stop rendering), when collaborators of the old organization
lose access, and when the destination is suspended. The live site's cached
pages are refreshed straight after the move, so it renders under the new
organization's plan at once.

#### Site content {#site-content}

The **Content** card lists what the site is built from, one tab per kind:
**Pages**, **Email designs**, **Layouts**, **Components**, **Templates** and
**Forms**. Each tab pages through every document in id order; nothing on it
is filtered. A page shows whether it is live and at which path, or a draft, and
whether it is in the trash; a form shows its submission count and whether it is
retired or archived.

Clicking a row — or its eye icon — opens that document's **draft preview in a
new tab**: what the besigner last saved, rendered with the site's own theme and
blocks. You do not need to be a member of the site or impersonate anyone, and
nothing you do there changes the site. A published page's menu also has **Visit
live page**.

What a plugin keeps for the site is shown below, by that plugin, when it is
installed on the platform — see [Automations](#staff-automations).

#### Automations {#staff-automations}

The **Automations** card — on a site's page, and **Organization automations** on
an organization's — comes from the Automation plugin. On a site it lists the
site's own automations, the organization automations that run on the site (with
**paused here** where the site has paused one), and its workflows; on an
organization, its automations and on how many sites each is paused. Automations
have no rendering, so a row opens a read-only view of the trigger and the steps.
Nothing here runs, pauses or edits an automation.

#### Organization automations {#staff-org-automations}

The **Organization automations** card on an organization's staff page lists that
organization's automations, whether each is on, and on how many of its sites each is
paused. It is read-only: click a row to read its trigger and steps.

#### Emails sent {#emails-sent}

**Emails sent** — on a site's staff page, and on an organization's for all of
its sites — lists every email the site sent, newest first: the recipient, the
subject and the sender tag (a campaign, a form notification, site account
mail), what became of it (sent, delivered, opened, bounced and why), and its
opens and clicks. It is the same delivery record the staff account page reads,
seen from the site instead of the person. Click a recipient, or anywhere on
the row, to open the message: the body is fetched from the sending provider on
that click — the log itself keeps no bodies — along with the links that were
followed. Reading a body is recorded in the audit log. Mail the platform sends to the
organization's own members — invitations, billing — belongs to no site and is on
each member's staff page. An organization with more than thirty sites reads the
first thirty and says so.

#### Media library {#staff-media-library}

**Media library** — on an organization's staff page for the workspace's shared
library, and on a site's for that site's own — lists the stored files, newest
first: a thumbnail, the name, the type, the size and when it was added. Every
column header orders the whole library, a page at a time. Files in the trash
are listed and marked **In trash**, because their bytes are still stored.
Click a file to open it: a preview, its storage path, who uploaded it, whether
it is public or private and who it is limited to, and where it is used — the
same usage scan the library's own "where is this used" runs, across every site
of the workspace.

The card is read-only: nothing here uploads, replaces or deletes a file.
A **private** file is previewed through a short-lived signed link minted for
staff on the media CDN, not by opening up storage; reopen the file for a new
link once it expires. Opening the card, each page of it and each file are
recorded in the audit log as data staff looked at (`media.library-viewed`,
`media.asset-viewed`).

### Users admin {#users-admin}

Staff-claim management and disabling users, with gated listing; a whole email
address typed in the search box looks the account up directly. Staff access is
granted to an **existing** account, so if someone isn't found, have them sign in to
Aglyn once and then search their email again.
Each account opens a **detail page** showing identity/auth state, staff role, every
organization membership with roles and per-site access, and its recent audit trail.

#### Accounts {#users-accounts}

The **Accounts** list holds every account in every sign-in pool: type a whole email
to look one up, or filter the directory, then **View** an account for its detail page.
From a row's menu, **super** staff **Grant staff** or **Revoke staff** and **Disable**
or **Enable** the account, each audited.

The list's **Filters** look past the loaded page into every pool: **User** (the
email), **Display name**, **UID**, **SSO pool** and **Sign-in providers** as typed
text, matched anywhere in it; **Created** and **Last sign-in** as dates; **Suspended**
picked as *Suspended (disabled)* or *Not suspended*, which reads the account's disabled
flag (set by **Disable account** and by a user lockdown, and shown on the row as a
**disabled** chip); **Staff claim** as true or false; and **Staff role** picked from
*support*, *billing* and *super*. A role picks the claim as stored, so a staff account granted no role (which
acts as *support*) is not matched by *support*. **Search** takes a whole email address
as an exact lookup, and anything else as part of an email, display name or uid.

Every filter you set and the search apply together, over every account in every pool.
Accounts live in Firebase Authentication rather than in a database the console can
query, so the list reads the whole directory and matches it: an **email is** or **UID
is** filter is a direct lookup instead, with the other filters applied to the account it
finds. Matches are paged, 200 at a time, and never cut short. The list reads up to 2,000
accounts to answer a filter; past that (or when an SSO pool is larger than the list can
read), every filter and the search are shown as not applied, with the reason, and the
list is the unfiltered directory until you look an account up by its exact email or
uid. See [Filter and search a list](../getting-started/console-tour.md#filter-and-search).

#### The account page {#user-detail}

An account's staff page shows its identity, staff role, organizations and audit
trail, with the support tools beside them: password help, sign-in history and email
delivery.

#### Identity {#user-identity}

The **Identity** card shows whether the account is **Active** or **Disabled**, its
staff role, its sign-in providers, when it was created and last signed in, and its
phone number with any do-not-contact record against it. Correct the **Display name**,
**Email** or **Photo URL** and **Save identity** to fix the account for its holder;
the edit is audited. **Impersonate** opens the console as this account, replacing
your session; see [Impersonation](#impersonation).

A phone number with **No opt-out recorded** is not consent to market to it — check
before calling or texting.

#### Organizations {#user-organizations}

Every organization this account belongs to, each with its type, the account's role
in it, and the sites it can reach — **All sites**, or each site with its own role.
Open an organization for its [staff page](#organization-detail).

#### Recent audit trail {#user-audit-trail}

On the detail page, **Recent audit trail** (what was done by or to the account) and
**Data access by staff** (who only looked at its data) each page through the account's
whole audit trail, newest first. Their **Filters** take **Action** (typed as it is
recorded, such as `user.disable`), **Action group** and **When** (before or after a
date), and **Search** finds an entry by the start of a word in its action, the actor's
address or uid, its target, scope, reason or note. Filters and search apply to the whole
trail rather than the page on screen, and each filter in force shows as a chip above
the table. Anything the table cannot apply is named in a note above it and left out
rather than applied to some entries (see [Filter and search a list](../getting-started/console-tour.md#filter-and-search)).

#### Data access by staff {#user-data-access}

**Data access by staff** lists each time a staff member opened this account's private
data without changing it — reading a sent email, for one. It is kept apart from the
audit trail so a burst of views cannot bury an impersonation, and it filters and
searches the same way.

#### Activity by this account {#user-activity}

The console actions this account took itself, across every organization and site,
newest first — as distinct from the staff actions taken on it.
**Activity by this account** filters by
action or date through its Filters panel, and its search finds entries by the start of a
word of the address or API key that made them or of the name of what changed — all on the
query that reads the account's activity across every site and organization, newest first.
The action group chips above it are shortcuts for the actions a plugin names.

#### Legal acceptances {#legal-acceptances}

A **Legal acceptances** card on the same page answers the two questions a terms
dispute asks: which version of the Terms and Privacy Policy this person accepted and
when, and whether the **30-day arbitration opt-out window** (ToS §18.5) is still open.
The window runs from the person's **first** acceptance of any version, so a later
re-acceptance does not restart it. Each row carries the content hashes of the exact
documents that were shown, the door the acceptance came through, and the IP recorded
at the time. The card is read-only — those records are evidence about the account
holder, and nothing in the product can add, amend or delete one.

If the card says the records **could not be read**, that is not the same as "no
acceptance on file": do not answer a dispute from that page until it loads. An
account can also legitimately have no record — accounts created before clickwrap
capture, and SSO/invite doors, never passed a consent checkbox. Those accounts are
asked to accept by a banner in the console the next time they sign in, as is anyone
whose accepted version has been superseded by a newer publish.

### Acquisition {#acquisition}

An **Acquisition** card on the detail page — and on each organization's page, for
the account that created it — says where the account came from in one line
("Referral from g2.com → /pricing → signed up with password"): the first visit's
landing page, referrer, campaign tags and ad click ids, the door it signed up
through, where it signed up from, and whether the sales workspace already knew
the person by address or, as a labeled guess, by name. It is recorded once, at
account creation, and read-only. See [Acquisition](acquisition.md).

### Password help {#password-help}

On that detail page, a **Password** card can email the account a
reset link, or set its password directly for an account that cannot receive mail.
Setting a password revokes the account's refresh tokens (so every device signs out)
and emails the holder that an admin changed it. Both actions need the **super** staff
role and are audited; the password itself is never recorded. An account with no email
address supports neither.

### Sign one device out {#sign-one-device-out}

A **Sign-in history** card on the same detail page lists every device that has signed
in to the account — browser and system, location, IP, first and last seen — and can
end the sessions on one of them. It is the answer to *"someone stole my laptop"* when
the person cannot reach their own Security tab, which is most of those calls.

Use it instead of **Disable**. Disabling takes the account away: they cannot then sign
in on their phone and carry on working. This does not touch the account or the
password.

**Read the confirmation out loud before you click it.** Two things are true and both
surprise people:

- **Every device signs out, not just the named one.** Firebase has no per-device
  refresh-token revocation, so the only lever that reaches the stored credential in
  another browser is account-wide. What *is* per-device is what happens next: the
  signed-out device is refused every time it tries to come back, because it cannot
  produce a fresh authentication, while the account holder signs in again normally and
  keeps working. The honest sentence is **"everyone signs out once, you sign back in,
  that device does not."**
- **A page already open on the signed-out device may keep reading *and writing* data
  for up to an hour.** Anything that goes through our servers stops within about
  fifteen seconds. Direct database access from a tab that is already open survives
  until its token expires — security rules key on that token, and they do not ask
  whether the session was revoked, so the tab keeps whatever write access the account
  had. It cannot get another token. Uploaded files are the exception: storage is
  closed to the client entirely, so those stop at once. Say this plainly to the
  account holder rather than implying the residual is read-only.

If the account holder may still have working sessions they do not recognize — or the
device is one you cannot see in the list — **change the password too**, which revokes
on the same terms and additionally takes back the credential.

Super staff only, and audited with the device id and the account. The account holder
has the same control themselves under **Manage account → Security → Recent sign-ins**.

If the card says the registry **could not be read**, that is not the same as "no other
devices": do not tell anyone their account is clean from that page until it loads.

### Email delivery {#email-delivery}

An **Email delivery** card on the same detail page answers *"they say they never got
it."* It lists every message we sent the account's addresses, newest first, a page at
a time: the subject, which of our senders produced it, when it was sent and delivered,
and whether it was opened or clicked. Its **Filters** take **Status** (a picker, one or
several: *Sent*, *Delivered*, *Bounced*, *Spam complaint* and the rest), **Sender** (the
tag exactly, such as `invite`), **Opens** and **Clicks** (equal to a number, for example
`0` for never opened),
**Sent** (before or after a date), and **Message** (contains a word of the subject).
**Search** finds a message by the start of a word in its subject, its sender, or the
address it went to, including the domain. Filters and search apply to the whole log
rather than the page on screen, and combine, except that **Message** and the search both
read the same words: while a search is typed, a Message filter is set aside with a note
saying so. See [Filter and search a list](../getting-started/console-tour.md#filter-and-search).

Read it before you resend anything. The four states that change what you do next:

- **Delivered, not opened.** It reached the mailbox. Check the spam folder with them
  rather than sending it again — a second copy lands in the same place.
- **Bounced.** The mailbox rejected it. A *permanent* bounce means the address does not
  exist, so correct the address; a *transient* one is a full mailbox or a busy server
  and will clear on its own. A permanent bounce also adds the address to the
  do-not-contact list, which is why their newsletters stopped.
- **Spam complaint.** Somebody pressed *report spam* on a message we sent. Never resend
  marketing to that address; transactional mail still goes.
- **Nothing at all.** See the limits below before concluding we never wrote to them.

**Open a row** to read the message itself. The dialog shows the full envelope —
from, reply-to, cc, message id — the timeline with a timestamp per state, the open and
click counts, every link the recipient actually followed, and the message rendered as it
was sent, with a plain-text tab beside it.

The body is fetched from the sending service at the moment you open it; we do not keep
copies of messages, which would mean storing every reset link and receipt we have ever
sent. Two consequences worth knowing: a message the service has aged out says so rather
than showing you a blank preview, and opening one is recorded in the audit log, because
reading somebody's mail is a legitimate support action and a sensitive one.

Links in the preview are inert on purpose. It is rendered in a locked-down frame with no
scripts and no navigation, so nothing in a customer's mail can act on your session — and
you cannot burn a single-use reset link by clicking it out of curiosity. The links the
recipient followed are listed separately, as text.

**Opens are approximate; clicks are not.** An open is recorded by a hidden image, and
most inboxes block images by default — a message with no open was very often read. A
click is a real action and can be trusted. Say it that way to the account holder rather
than telling them our records show they did not read it.

**What the card cannot see.** The history is built from delivery events reported by the
sending service, which only start when that feed is connected. Nothing sent before then
appears on its own — see *Import delivery history* below. Nor does mail sent to a
*different* address than the one on the account now: the log is filed by address, so an
account whose email was changed keeps its older mail under the old one. An empty table is
not proof that nothing was sent.

### Import delivery history {#import-delivery-history}

On **Staff → System emails** there is an **Import delivery history** card. It reads the
sending service's own record of already-sent mail and files each message under its
recipient, which is what puts pre-existing mail on the Email delivery cards.

Run it once after connecting the delivery feed, and again any time the feed was down for
a stretch. It is safe to run as often as you like: a message the live feed already
recorded is left untouched, and no open or click counts are invented — the history only
reports a final status per message, so an imported row shows *delivered* or *bounced* but
never "opened three times".

Two things imported rows do not carry, because the history does not include them:

- **Which of our senders produced the message.** That comes from a tag on the send, so an
  imported row shows the subject and no sender label.
- **Open and click counts.** Only the live feed reports those. A message that arrived
  through the import shows engagement only from the moment the feed picked it up.

It needs its own credential — a full-access API key in `RESEND_READ_API_KEY`. The key
that sends your mail is scoped to sending and cannot read message history, which is the
correct posture for it: a leaked sending key should not be able to list everyone you have
ever emailed. Without that variable the card says so and changes nothing.

If the card says the log **could not be read**, that is not the same as "we never
emailed them": do not tell anyone their mail was or was not sent from that page until
it loads.

The record is ours, not the sending service's. It survives that vendor's own retention
window, and it survives replacing the vendor.

### Organization page cards {#organization-page-cards}

What each card on an organization's staff page is for, top to bottom. The page
itself is described under [Organization detail](#organization-detail).

#### Staff actions {#org-staff-actions}

The **Staff actions** card holds the audited controls for the whole organization:
**Override** its plan and limits, **Suspend** it, flag it for GDPR **Erasure**, or
**Pause AI**.

**Override** opens the [entitlement editor](#entitlement-editor), **Suspend** takes
every one of its sites down, and **Pause AI** stops its AI. Chips beside them say when it is suspended, flagged for erasure or has
AI paused.

**Override** needs the **billing** or **super** staff role; Suspend and Pause AI need
**super**, and each button is the same one the Organizations list offers. See
[Lockdown](lockdown.md) for what a suspension does and [Pausing AI for one
workspace](lockdown.md#ai-pause) for the AI pause.

#### Edit organization {#org-edit}

Correct the organization's **Name**, logos, **Contact email**, **Phone** and
**Website** for the customer, then **Save organization**; the change is written to the
organization's activity log.

The card also shows the **Platform billing address** — what Aglyn invoices the
organization at — read-only: the customer edits it in Billing → Settings. Transferring
ownership, handing the organization off and asking it to upgrade are here too; see
[Organization detail](#organization-detail).

#### Sites {#org-sites}

Every site the organization owns, each with the same row menu as the Sites list:
open a site for its [staff page](#site-detail), visit it live, or open its preview. A
list that could not be read in full says so, because the count also feeds the
organization's site usage against its plan.

#### Members {#org-members}

The organization's roster: each member's role, **all sites** for a member who can
reach every site, and **staff · no seat** for a staff member, who takes none of the
organization's seats. Seats themselves are counted in **Effective entitlements**.

#### Effective entitlements {#org-effective-entitlements}

Every limit as it resolves for this organization — **Effective** beside its **Plan
default** and how much is **Used** — with an **override** chip where staff changed
it and the AI add-on marked where it adds to a band. To change one, use **Override**
on the [Staff actions](#org-staff-actions) card.

#### Metered usage {#org-metered-usage}

The organization's monthly usage rollups — page views, storage, form submissions and
their cost — with the change from the month before. A warning that the rollups could
not be read means a failed read, not zero usage.

#### Enterprise custom billing {#enterprise-custom-billing}

Provision a negotiated price for an organization: enter the **Custom price** per
month, how it is **Billed**, the **Base plan** it rides on, and whether to **Invoice
now** (net-30, no card) or **Send a Checkout link**, then provision it.

As you type, the card checks the price against the organization's measured cost and
its full-use floor, and provisioning is refused below the floor; see [Applying a
coupon and quoting a custom price](#discount-floors). An organization already on a
custom price shows it at the top of the card.

#### Contract rates {#contract-rates}

The rates a Custom contract sells its additions and its usage past the contract at.
Without a rate card, a Custom organization buys no add-ons and is refused past its
contracted amounts. With one, its owner can add sites, team seats, collaborators,
datasets, POS registers and AI credit blocks from **Billing**, and usage past the
contract can bill automatically.

- **Contracted amounts** shows what the deal includes. Change those with the
  entitlement overrides.
- **Additions** and **Usage past the contract**: leave a field empty for the public
  Pro rate, or enter the rate the deal negotiated.
- **Bill usage past the contract automatically** turns usage billing on from the next
  calendar month. Usage is invoiced monthly. On a yearly contract it comes on its own
  monthly invoice, not at renewal.
- **Monthly ceiling**: leave it empty for no ceiling, which is the default. With a
  figure, usage stops billing at it, the contracted amounts become hard limits until
  the month turns, and staff get an alert.
- **Bill page views, media storage and form submissions past the contract** is on by
  default. Leave each rate empty to bill at cost + 30%, or enter the rate the deal
  negotiated. Turned off, those three are hard limits.
- A card-paid contract is charged for an addition when it is made. A contract paid by
  invoice gets the addition on its next invoice.

Saving checks every rate against cost + 30% at full use on this organization's own
amounts. A rate under it shows a warning with the figures; choose **Save below floor**
to keep it. The card then shows when the rates were accepted below the floor, and the
audit log records who accepted them.

A customer's addition is also checked against the whole contract's floor. When it
would fall under, it is held, nothing is charged, and staff get an alert. A rate saved
below the floor does not cause a hold by itself. **Remove rate card** returns the
organization to selling nothing past its contract.

#### Recent admin actions on this organization {#org-recent-admin-actions}

The staff audit entries that reference this organization, from the latest 200 in the
log: each shows the action, who did it, when, and the reason they gave. The full,
filterable record is on the [Audit log](#audit-log).

#### Organization activity {#org-activity}

What the organization did itself — invites, role changes, billing edits and its sites'
changes — newest first: the same feed its owner reads, with each row's details adding
the stored code and path and linking to the staff pages. Use it beside **Recent admin
actions**, which lists only what staff did.

#### Success manager {#success-manager}

Name the success manager an organization is promised: enter their **Name** and
**Email** and **Save**. They are copied by email on every support ticket and reply,
and on a plan that includes one, the customer sees their name.

On a plan that promises a manager, the card warns while nobody is assigned, because
the customer is told one is on the way. Clearing the email un-assigns the manager. On a
plan that does not include one, setting a manager still copies them, but the customer
is not told.

### Site page cards {#site-page-cards}

Cards on a site's staff page that the [Site detail](#site-detail) list does not
describe on their own.

#### Usage {#site-usage}

Live counts for this site — published pages, all pages, the organization's media
files, site members and storage in MB — the figures its organization's plan limits are
measured against. To change a limit, override it on the organization's [Staff
actions](#org-staff-actions) card.

#### Settings snapshot {#site-settings-snapshot}

A read-only look at the site's settings that support questions turn on: its
**Locales**, its Google Analytics **measurement id**, whether it is **password
protected**, and which pages are its store's product and collection templates. Change
them from the site's own settings, as a member or by impersonating its owner.

### Staff notes {#staff-notes}

Free-text support/billing context on each organization's detail
page, visible to staff only (never in tenant-readable data) and audited.

### Broadcast announcements {#broadcast-announcements}

Push a product announcement or maintenance notice as
an in-app notification to every organization's owner/admins (optionally one plan
tier), respecting each recipient's mute preferences; audited.

The **Broadcast announcement** card is at the foot of the staff overview. Give it a
**Title**, pick the **Audience** (*Every org*, or only *Starter*, *Pro* or *Business*
organizations), add an optional **Body**, and type a **Reason** of at least eight
characters, which is recorded on the audit trail. A broadcast reaches every
organization in the audience and cannot be recalled, so read it twice before you
send it.

### Billing insight {#billing-insight}

Every organization's Stripe **invoice history** and default
**payment method** (with delinquency state) render on its detail page.

**Staff → Margin** scans organizations on request and ranks them worst margin first. Its
per-organization table's **Filters** and **Search** choose which organizations the scan
reads, across all of them: **Organization** (*contains* a word, or *is* the whole name),
**Stored plan** (a picker), and a search that matches the start of any word in the
name. Changing one rescans from the start, and every figure on the page then describes
the organizations that match. Month, net revenue, margin and the band readings are
worked out from each organization's usage after it is read, so they are not offered as
filters, and the worst-first order is the order of the organizations read so far. A
filter the scan cannot answer is named above the table as not applied, with its
reason — Organization *contains* together with a search, for one, since both read the
same name words. See [Filter and search a list](../getting-started/console-tour.md#filter-and-search).

### Margin & utilization {#margin-utilization}

**Staff → Margin** measures how much of its plan's included bands each organization
uses and what margin the plan leaves after infrastructure cost: press **Scan
organizations**, then read the fleet figures and the table, worst margin first.

#### Scan {#margin-scan}

Press **Scan organizations** to read the figures: nothing is read until you do,
because each organization costs four Firestore reads. The scan reads each organization's newest usage rollup
and prices it through the shared cost model, a page of organizations at a time:
**Scan the next page** reads more, and **Rescan from the start** begins again. Until
every organization has been read, a warning above the figures says they describe only
the organizations read so far.

#### Utilization across the fleet {#margin-fleet-utilization}

The median and spread of each included band across the organizations scanned, each
measured against the band its **own** plan sells. A band that is uncapped, or that
the plan does not include, is left out rather than counted as 0%, and a dash means no
organization in the scan has a percentage on that band.

#### Margin {#margin-fleet-margin}

The median margin of the organizations scanned, how many are under the margin floor
and how many are underwater (below zero), and total cost against net revenue, with
the AI add-on's share of that revenue. It is a contribution margin — net revenue less
infrastructure COGS, on the same arithmetic the discount guardrail uses — not a
profit.

#### By organization, worst margin first {#margin-by-organization}

One row per organization scanned, thinnest margin first; select a row to open that
organization's staff page. The table shows the 200 worst and says so when there are
more, while every figure above it still covers all of them. Its **Filters** and
**Search** choose which organizations the scan reads, as described under
[Billing insight](#billing-insight).

### [Refunds](refunds.md) {#refunds}

Directly under the invoice history, **Refund a charge** issues a full or partial
refund against one of that organization's charges without leaving Aglyn. Any staff
role can read the charges and how much of each is already refunded; **issuing** one
is `super`, because it is the only staff action that sends money out. A reason is
required, the confirmation names the amount and the charge, and the result is
audited — see the [refunds runbook](refunds.md) before you use it, particularly on
why a refund is a loss rather than a reversal.

### Impersonation {#impersonation}

Staff can open the console as a customer account (audited **with a
required reason**, AGL-2125 — the dialog will not submit without one; a
pinned warning banner with one-click exit shows for the entire session; staff
accounts cannot be impersonated).

### System emails {#system-emails}

The mail Aglyn itself sends: organization invites, the monthly usage summary,
the email copy of console notifications, staff alerts, workspace notices, the CRM
digest and task reminders, the weekly insights digest, report receipts and plugin
review updates. Each one ships with built-in copy and can be
replaced with a designed template built in the besigner, using email-safe blocks
only. Set the subject and preheader from the editor's **Properties** panel; merge
tokens the email supplies are listed there, and any token left unresolved is blanked
before sending. **Reset to default** puts the built-in copy back.
The list is generated from the emails the product actually sends, so staff edit the
system emails that exist — adding one is a code change. Password reset and email
verification are Aglyn's own and are fully editable. Billing emails — receipts, failed
payments, refunds — are sent by Stripe from its Dashboard and are listed read-only.

Some of these emails are written fresh for each send: a digest's list, an alert's
figures, a notification's title and detail. Their built-in copy is that text in one
merge token, such as `{{digest.body}}` or `{{notification.title}}`. A design can put
the token anywhere, add a heading or a button around it, and change the footer's
reason line. Web addresses in a text block become links when the mail is sent.

Every one of them goes out with a header and footer of its own: the Aglyn wordmark,
linked to aglyn.com, above it, and below it a line saying why the recipient is getting
the mail, a link to support, and the copyright line with Aglyn's postal address. A
designed template that places none of the marketing site's email blocks goes out in the
same header and footer, less any part it draws itself: a design with its own **Header**
gets only the footer, and one with its own **Footer** gets only the header. Mail Aglyn sends to its own staff, and receipts to people who
filed a report, always use Aglyn's brand. Mail to an organization's people uses that
organization's brand. Buttons and links use the console theme's colors, or a white-label organization's brand
color when it set one, and a color picked from the theme in the editor goes out as that
color. The editor's canvas doesn't draw them, because they are added
when the mail is sent; a test send shows them.

The editor also offers the platform marketing site's email blocks, such as its header
and footer, under **Your email blocks**, and draws them where you place them. They come
from the site that `PLATFORM_MARKETING_HOST_ID` names; without one, the drawer offers
none. Blocks are made and changed on that site, so **Save as reusable component** isn't
offered here. Mail sent under the Aglyn brand carries them, and a design that places
them uses them **instead of** the built-in header and footer — nothing is added around
them. Mail to the people of a white-label organization leaves them out and never
carries Aglyn's header or footer: it gets the organization's own email logo, or its
product name, and a footer with the reason and the organization's support link, if it
set one. On the marketing site, a block's **Used by** lists the system emails that place
it.

#### Edit a system email {#edit-a-system-email}

The **System emails** card lists every email Aglyn sends, each marked **Using default**
or **Customized**: press **Design** (or **Edit**) to replace a row's built-in copy with
a template from the besigner, **Send test** to see it in an inbox, and **Reset to
default** to put the built-in copy back.

A row the console cannot change links out instead: Stripe's billing emails open the
Stripe Dashboard, and a row Firebase sends opens the Firebase console.

#### Platform send rate {#platform-send-rate}

At the top of the same page. Everything Aglyn sends leaves on **one** Resend key
and the provider's rate limit is per account, so a throttle lands on every
customer's password resets at the same time whatever domain each site sends
from. This is the ceiling on outbound mail per hour across the whole platform,
and it is a **value, not a deploy**: a sending-domain warm-up or a
deliverability incident is handled by changing the number here.

Reputation is not shared the same way the rate limit is. Under a `p=reject`
DMARC record, a hit is a rejection rather than a spam folder — and which mail it
reaches depends on the domain: the platform's own account mail is on its own
name, a site with a sending domain of its own carries its reputation alone, and
the sites with none share one of four pooled members, which is why only
transactional mail leaves on those.

The card shows the current hour's volume beside the ceiling, because the
question during an incident is never "what is the limit" but "are we near it".

**What the ceiling can and cannot do.** It can defer a marketing **campaign**
and a scheduled **bulk sweep** (the monthly usage summary). It can **never**
refuse transactional mail — password resets, invites, order receipts, booking
reminders — at any value. Those are counted, because the ceiling is about total
volume through the provider account, but they send regardless.

Nothing is lost when the ceiling bites. A scheduled campaign over it goes back
to `scheduled` and the 15-minute processor picks it up in the next window; a
usage-summary run stops without stamping the orgs it did not reach, and the
hourly firing on the 1st and 2nd of the month mails them.

Reading the value needs any staff role; **changing it needs `super`**, the same
bar as feature flags, and every change writes an audit row with the before, the
after and the reason typed into the **Why** box.

#### Platform suppressions {#platform-suppressions}

Also on the System emails page: every address that bounced permanently or
reported spam on any send from any site. Nothing in the product mails one
until it is released with **Release**, in the ⋮ menu at the end of its row,
which asks for a reason in its **Why** box and writes an audit row. A released entry stays on the list, marked
**Released** with its date, as the record that the suppression was honored
while it stood. A **Banned account** entry can't be released here: it belongs to
a banned account, and lifting the ban on [Lockdown](lockdown.md#ban-mail)
releases it.

The list's **Filters** narrows it by **Status** (*Active* or *Released*),
**Reason** (*Bounced*, *Marked as spam*, *Recorded by staff*, *No mail server* or
*Banned account*, one or several),
**Learned from** (the tag of the send that failed, such as `invite`), **Site ID**
(typed exactly), and **Last reported** (*is*, *is after*, *is on or after*, *is
before* or *is on or before* a day). Last reported is the latest failure, so it can
be later than the **Since** date the table shows, which is when the address was
first suppressed. The search box finds an address by the start of any part of it:
the whole address, the local part, a piece of it such as `doe` in `jane.doe`, or
the domain, with or without the `@`. It reads one word, and matches up to the
first twelve characters typed; a note above the list says so when you type
more. Every filter and the search combine, and all of them apply to the whole
list rather than the page on screen, newest failure first. Each filter in
force shows as a chip above the list; remove the chip to drop it.

Every combination the panel offers is one query, so none is refused; a
filter the list ever could not apply would be named in a note above the list
and left off entirely, never applied to some rows and not others. See [Filter and search a list](../getting-started/console-tour.md#filter-and-search).

### Platform settings {#platform-settings}

**Staff → Platform settings** holds the settings that describe the platform rather
than one organization, each changed without a deploy and audited with the reason you
give:

- the [free workspace limit](#free-workspace-limit) — how many free workspaces one
  account may hold;
- where this deployment files sales tax — see [Sales tax
  return](sales-tax-return.md#where-this-deployment-files);
- the [first-party hosts](#first-party-hosts) the platform serves itself.

### [Feature flags](feature-flags.md) {#feature-flags}

Release-gate console features via Remote
Config, with percentage rollout; staff preview everything.

### [Multi-tenant architecture](architecture-multi-tenancy.md) {#multi-tenant-architecture}

How organizations,
membership, security rules, subdomains, and billing attribution fit together.

### Audit archival {#audit-archival}

Audit entries older than 90 days move nightly into a compliance trail in Storage
and are kept a further 365 days: on the Audit log's **Archive** card, pick the month
an entry was written to read it back.

The nightly cron writes the trail as JSON lines, partitioned by month, and also
reminds staff of GDPR erasure requests past their 7-day hold.

### [Organization suspension](lockdown.md) {#organization-suspension}

A staff toggle that serves 503s on the org's sites and shows the
owner a banner.

### [Operator alerts](operator-alerts.md) {#operator-alerts}

Every event the operator must hear about (a lost dispute, a failed erasure, a red health
check, a webhook failing its signature) with its switch and its delivery: immediately, or
in one daily digest. Also shows where alert email goes, whether the out-of-band webhook is
set, and a **Send test** for each type. Reading is any staff role; changing is super.

### [AI monitoring](ai-monitoring.md) {#ai-monitoring}

One organization's AI in full on its staff page — the add-on, the credit
pool and its parts, overage and refusals, generation jobs, the people spending
the most, and the margin — plus the AI columns on the usage table and the
Organizations list, the add-on's share on Margin utilization, and the month's
spend leaderboard on Assist signal.

### [Sales tax return](sales-tax-return.md) {#sales-tax-return}

The quarterly Texas return: pick a
period, read the Form 01-114 figures for Texas, see every row the sweep could not
fully read, and export the working papers for the Webfile session.

### Audit log viewer {#audit-log}

A record of staff actions, newest first. Click an entry to read its reason, note and
before/after below the list.

#### Admin actions {#audit-admin-actions}

The **Admin actions** table lists every staff change, newest first: filter or search
it to find an entry, click the entry to read its reason, note and before/after, and
use **Export CSV** to keep what the filters match.

The list filters through its table's toolbar, across the whole log rather than the page on
screen:

- **Action** (typed as it is recorded, such as `org.override`, or several at once),
  **Who (uid)** and **Target** (the record's path, such as `orgs/acme`).
- **Action group** groups entries by their namespace, with every AI-related entry — the
  customer overage controls, the free-spend pause, and the AI actions themselves — under one
  **AI** group.
- **Target type** is the kind of record acted on (`orgs`, `users`, `hosts`, `lockdowns` and
  so on), and **Site** is the site acted on, by its id: a site itself or anything filed under
  one.
- **Scope** picks the lockdown, quarantine or report scope an entry was written with.
- **When** takes one date bound, before or after a date.
- **Search** finds an entry by the start of a word in its action, the actor's address or uid,
  its target, scope, reason or note. It matches one word at a time, up to its first twelve
  characters.

Every filter and the search combine, and each filter in force shows as a chip above the
list. The pickers offer every scope and target type the log's writers record, plus any the
entries on screen show. A combination the log cannot answer at once, such as two
multi-value filters with more than thirty values between them, is named in a note above the
list and not applied, rather than applied to some entries. **Export CSV** exports what the
filters and search match, up to 5,000 entries, and says when there were more. See
[Filter and search a list](../getting-started/console-tour.md#filter-and-search).

### Coupons {#coupons}

Discount codes for **Aglyn's own subscriptions**. They live in Stripe — the console
creates them there and reads them back, so a coupon made in the Stripe Dashboard shows
up here and vice versa. Nothing on this page touches the discount codes a *customer*
creates for their own storefront; those belong to the commerce plugin on their site.

#### Create a coupon {#create-a-coupon}

Make a discount code for Aglyn's own subscriptions here: give it a name, a type and a
duration, read the cost warnings the form shows, then create it.

**Create a coupon** takes a name (the text that appears on the customer's invoice), a
type — **Percent off** or **Fixed amount off** — what it **Applies to**, a **Duration**
of *Once*, *Repeating* (for a number of months) or *Forever*, and optionally a
**redemption code**, a **max redemptions** cap and an expiry date. A coupon with no code
is applied by staff to a subscription; a coupon with one can be typed by the customer at
checkout.

The three durations cover the usual deal terms:

| To offer | Choose | What it comes off |
|---|---|---|
| The first month off | *Once* | The first charge — the first month on monthly billing |
| Off the annual purchase | *Once* | The first charge — on annual billing, the whole first year |
| The first two (or N) months off | *Repeating*, 2 (or N) months | The charges in those months — on annual billing, the first annual charge |
| A standing discount | *Forever* | Every charge |

A fixed amount comes off each charge it reaches, so $100 off an annual purchase is $100
off the year, not $100 a month.

##### What a coupon applies to {#coupon-applies-to}

**Applies to** decides which lines of the customer's bill the discount reaches:

| Choice | What it comes off | What still bills |
|---|---|---|
| *The whole subscription* (the default) | Every line: the plan, its add-ons and usage past the plan's limits | Nothing the discount reaches |
| *Base price only, any plan* | The base price of whichever plan the customer subscribes to | Add-ons and usage past the plan's limits. A move to another plan keeps the discount on the new plan's base price |
| *Base price only, one plan* (pick the plan) | That plan's base price | Add-ons, usage past the plan's limits, and a move to any other plan, which is billed at its full price |

A base-price coupon is a real subscription with the plan's price discounted, not a staff
comp. The customer adds a card and subscribes as usual, and everything the base price
does not cover is charged to that card as normal: add-ons they buy, and usage past what
the plan includes. A comp, by contrast, bills nothing at all.

Combined with a duration, it covers the common offers:

| To offer | Applies to | Type and duration |
|---|---|---|
| A plan free for as long as they subscribe, usage still billed | *Base price only, one plan* | 100% off, *Forever* |
| A plan free for the first two years, then billing starts | *Base price only, one plan* | 100% off, *Repeating*, 24 months |
| Half off a plan's price for the first six months | *Base price only, one plan* | 50% off, *Repeating*, 6 months |
| Any plan's price free for the first year | *Base price only, any plan* | 100% off, *Repeating*, 12 months |

When a repeating coupon ends, the subscription bills at the plan's list price from the
next charge, with nothing for anyone to do. On annual billing, *Repeating* for 24 months
reaches the first two annual charges.

A code for one plan is refused on any other plan, with a message that names the plan it
is for: at checkout ("This code is for the Starter plan."), on the Billing page's quote,
and when staff apply the coupon from an organization's page. A link or a plan change that
carries such a code onto another plan leaves it off with a one-line notice, rather than
showing it as applied to a price it does not reduce. When a customer on a one-plan coupon
upgrades without a code, the new plan is billed in full; if they later return to the plan
the coupon is for, the coupon's remaining months apply to it again. An upgrade made with a
code, from a link or a proposal, replaces the coupon with that code.

The plan's base price is found from the deployment's own plan prices, the same price ids
checkout sells
([Plan and add-on price ids](../developers/self-hosting-environment.md#stripe-prices)), so
a self-hosted install limits coupons to its own plans with no further setup. The page
refuses to create a base-price coupon for a plan with no price configured, and says which
setting to add. *Base price only, any plan* reaches the plans that have a price at the
time the coupon is created.

Before you commit, the form shows two readings. Neither stops you creating the coupon,
apart from the sign-off a discount of 40% or more asks for.

The **full-use cost** warning says what the discount spends. A code can be redeemed on
any paid plan, monthly or annual (or, for a *Base price only, one plan* coupon, on that
plan only), so the form prices the discount on every plan it can reach as if the customer
used everything the plan includes — every band at 100%, at the
platform's own cost rates — on the charges the chosen duration reaches, after Stripe's
fee. A discount that only spends the margin a plan carries above that cost is marked as
covering it. One that reaches into the cost is shown as a warning: how many plan and
billing combinations it is under on, and for the worst one, what each discounted charge
keeps against what it costs, how far under that is, how many of the first twelve months
it touches, and how the first year covers its cost as a whole. A first-month coupon
can be under cost on its one charge and still leave the year well covered, and the
warning says so. The form also shows the deepest percentage every plan carries on every
charge. The coupon is created either way, and the server returns the same warning with it.
Turning a code back on shows and returns the warning too, and a code a customer types at
checkout is always applied — its verdict is recorded on the subscription in Stripe
(`full_use_ok`, `full_use_coverage`, `full_use_first_year_coverage`) for staff to read,
never shown to the customer.

The **net-margin rating** is what is left after Stripe's fees and the cost of serving a
typical customer. It is illustrative only: the binding check runs on the server when the
discount is actually applied, so a rating that looks survivable is not permission.

That percentage is a **contribution margin**: net revenue less infrastructure COGS, and
nothing else. Support, customer acquisition and overhead are not in the figure anywhere,
so treat it as a ceiling rather than a profit. The infrastructure number behind it is a
per-site floor for almost every organization — measured usage only replaces it once it
costs more than the floor, which no organization's usage does yet.

#### Applying a coupon and quoting a custom price {#discount-floors}

A coupon applied from an organization's page is judged on **that** organization: its
plan, its entitlement overrides, the sites and seats it bought, the price it actually pays
and its billing interval, on the charges the coupon's duration reaches. A base-price
coupon is judged on the plan's price alone, since the add-ons still bill in full, and a
coupon for another plan's base price is refused, because it would take nothing off. The card shows the
full-use warning beside the net-margin rating, and the apply route returns it with its
answer. It does not stop the discount: only the net-margin rating's **block** asks for
**Override the margin floor**, exactly as before.

The cancel flow's winback discount (50% off for two months) is offered and applied as
before. Its full-use verdict on this organization is recorded on the applied winback for
staff, never shown to the customer.

The **Enterprise custom billing** card is the one place the full-use cost is a hard
limit. A negotiated price is held to a higher bar: after
Stripe's fee it must cover **1.3×** what the organization would cost using every band
the deal's base plan, its overrides and its add-ons include. The card shows the figure as
you type, and provisioning is refused below it, with the floor and the figures in the
message. A band that is unlimited cannot be costed, so a deal on one cannot be
provisioned until an entitlement override bounds it.

#### Existing coupons {#existing-coupons}

**Existing coupons** lists Stripe coupons with what each **Applies to** (*Whole
subscription*, *Base price, any plan*, or *Base price, Starter* and so on), their
promotion codes, redemption count, and a **valid** or **expired** state, a page at a
time. The list reads **every**
coupon and promotion code Stripe holds, not a first page of them, and its toolbar filters
and searches all of them, not only the page shown: **Duration** (*Once*, *Repeating*,
*Forever*) and **Status** (*Valid*, *Expired*) are pickers; the coupon name filters as
typed text (contains, does not contain, equals, starts with, ends with, empty, not
empty); the redemption count filters as a number; and the search matches a coupon's
name, its Stripe id or any of its promotion codes. Every filter combines with every
other and with the search. See [Filter and search a list](../getting-started/console-tour.md#filter-and-search).
The fields above the list are the create form, not filters.

Stripe cannot filter or search coupons by any of these, so this list is answered by the
console over the whole set it read from Stripe rather than by a database query. Past
1,000 coupons or 2,000 promotion codes it refuses to answer, with a message saying so,
rather than filter part of them; the organization page's coupon picker reads the same
set and stays empty in that case. A filter the list cannot apply — a field it does not
filter by, or an operator that field does not offer — shows a notice above the table,
"*Filter* is not applied: *why*", and is left out rather than applied to some rows.

The ⋮ menu at the end of a coupon's row holds **Activate** or **Deactivate** for each of
its promotion codes, named by the code. Checkout only resolves a code
that is active, so a deactivated code is reported to the customer as one we do not
recognize — deactivating is how a code is pulled mid-campaign, and activating is how a
code that was turned off is put back. Both directions ask for confirmation first and are
recorded in the staff audit log; turning a code back on for a discount of 40% or more
also asks for the same sign-off creating it would, and shows the code's full-use warning.
A discount already applied to a subscription is unaffected either way. The list's
**Full-use cost** column marks each coupon as covering its cost or under it, with the
worst plan's coverage; hover it for the figures.

### Do not contact {#contact-suppressions}

The platform do-not-contact list for **phone numbers** — calls and texts. It is not the
email unsubscribe list; email opt-outs live with the campaign that sent them.

Aglyn sends no marketing calls or texts today, and the page says so: there is no consent
record behind them yet. The list exists so that an outbound program has something to
check the day one starts, and so that an opt-out we receive *now* is not lost.

#### Record a request {#record-a-dnc-request}

**Record a request** is for an opt-out that arrived outside the product — by email to
the privacy address, or spoken on a call. (On aglyn.com that address is
privacy@aglyn.com.) Give the number, how the request arrived (*Email*, *Said
on a call* or *Other / staff*), the channels it covers (**Calls**, **Texts** or both), and a
note. Replying STOP to a text will be handled automatically once texting exists; this
form is for everything that does not arrive that way.

If they also asked us to **delete the number we hold**, tick that box and give the
account uid. The number stays on the suppression list — that is the only thing that
keeps it from being dialled again — and what is deleted is the copy on their profile,
with SSO blocked from re-asserting it on the next sign-in.

A suppression **outlives the contact record**, and it can be undone: a number the person
later opts back in for is marked **Opted back in** rather than removed, so the history of
what was asked and when survives.

#### Suppressed numbers {#suppressed-numbers}

**Suppressed numbers** lists every record, most recently changed first, a page at a
time, and its heading counts every number currently suppressed across the whole list,
not only the page on screen. It has no filters or search.

### Access {#access}

Access is gated on a **staff claim**, enforced per handler and by scoped Firestore
rules. The area doesn't advertise itself: `/admin/*` returns a plain **404** to anyone
without the claim, and the **Staff console** entry is hidden from the account menu
rather than shown-and-refused.

:::note Internal documentation
Deeper runbooks for staff operations live with the platform ops docs, not in this public
site.
:::

## Which identity holds staff

A staff claim lives on **one Firebase Auth user record**, and Aglyn has more than one
pool of them: the project-level pool, plus a separate pool for every organization
using [SAML SSO](../enterprise/sso.md). The same person can exist in two pools with
two different records, and **a claim on one is invisible to the other** — which is
why a grant can look successful while the person still gets a 404.

**Staff can be granted to any identity.** SSO is an option, never a requirement:

- an SSO identity in Aglyn's own tenant;
- an identity in the project pool, signing in with a password or Google;
- an SSO identity in a **customer organization's** tenant.

All three are valid and supported. When a grant is made, the audit row records the
**pool** alongside the uid, because a uid on its own does not identify an account when
two pools can hold the same one.

### Staff inside a customer's tenant — a property worth knowing

If a staff claim is granted to an identity that lives in a *customer's* SSO tenant,
**that customer's IdP administrator controls authentication for it.** They cannot mint
a staff claim — the claim is Aglyn's — but they control who can authenticate *as* the
identity that holds one, and they control whether it keeps existing.

This is allowed and sometimes unavoidable. Two things make it safe to live with:

- prefer granting staff to an identity in a tenant Aglyn controls, where there is a
  choice;
- treat a customer-tenant staff grant as a **reviewable** row: it is exactly what a
  staff-access review should be looking at, and the staff user list shows the tenant
  so it is not an undifferentiated email address.

### Offboarding

How a staff person is removed depends on which identity holds the grant:

1. **Revoke the staff claim** in the users admin. This is the step that always applies,
   and it targets the pool the identity actually lives in.
2. **Disable or delete the account** in whichever directory owns it — Google Workspace
   for an `@aglyn.com` identity, the customer's IdP for a customer-tenant identity, or
   Firebase Auth directly for a project-pool account.

Revoking the claim is not instant on its own: a claim change reaches a signed-in
session at its next **ID-token refresh**, which the console forces once per page load,
so a reload picks it up within about an hour at worst. When speed matters, disabling
the account and revoking its refresh tokens ends the session immediately.

## Break-glass access

**One consumer Google account — outside the Workspace domain, in the project pool
rather than the SAML tenant — holds `super` staff permanently and by design.** It is
not an oversight, not a migration leftover, and should not be "tidied up" — it is the
account that still works when SSO does not. Which account it is belongs in the
password manager, not in a published page: naming it here would hand an attacker the
one identity that is outside Workspace enforcement. If SAML is
misconfigured, the IdP is down, or a domain rule is set wrong, this is the way back in.

It is a deliberate trade, and the cost is real: an identity outside Google Workspace
has **no enforced MFA, no central offboarding, and no admin session revocation.** The
whole mitigation sits on the Google account itself —

- strong two-factor, ideally a **passkey** or hardware key;
- a unique password, never reused anywhere;
- treated as a privileged credential, because it is one.

The rule below is written so it can never refuse this account: the account is on an
ungoverned domain, so it falls outside the rule by construction rather than by an
exception someone has to remember to maintain.

## Requiring SSO for a company domain

An operator can require that **every identity on a given email domain authenticates
through a specific SSO tenant.** The point is narrow: an address on a company domain
that signs in with a password or a personal Google account looks like a company
identity while being governed like a personal one — outside the directory's MFA,
offboarding and revocation.

**This is a rule about a domain, not about staff.** It applies whether or not the
person is staff, and it never requires staff to use SSO. Staff on other domains are
untouched.

Two settings, both empty/off by default:

| Setting | Meaning |
| --- | --- |
| `AGLYN_SSO_REQUIRED_DOMAINS` | `domain=tenantId` pairs, e.g. `example.com=example-tenant`. Empty means no domain is governed. |
| `AGLYN_SSO_DOMAIN_ENFORCEMENT` | `on` to refuse non-compliant sign-ins. Anything else is off. |
| `AGLYN_SSO_EXEMPT_EMAILS` | Addresses on a governed domain that may still sign in without SSO, such as an app store reviewer's demo login. `name+tag*@domain` also admits every address extending that plus tag, such as the sign-up canary's stamped addresses. Empty by default. |

Both must be set for anything to be refused, and only one case is ever refused: an
address on a governed domain signing in with **no SSO tenant at all**. An identity on a
governed domain that signs in through a *different* tenant is allowed and flagged for
review, not blocked.

:::info Self-hosting
These default to empty, so a self-hosted install governs nothing unless its operator
configures it — with **their** domain and **their** tenant. Aglyn's own domain is not
compiled in anywhere.
:::

Turning enforcement on is a one-way door for anyone it refuses, so before flipping it:

1. confirm SSO staff access works through a **real sign-in**, not a token inspection;
2. migrate or retire every existing identity on the governed domain that has no tenant
   — including **automation accounts**, which are easy to forget and will simply stop
   being able to sign in.

## Why am I getting a 404?

`/admin/*` returns a plain 404 with no explanation, deliberately — a stranger should
not learn the staff console exists. That makes a *genuine* staff member's failure hard
to tell apart from a broken route.

`GET /api/auth/staff-self-check`, with your own ID token, answers it. It reports the
uid, email and pool of the session you are actually signed in as, whether that token
carries the staff claim, and — if **your own address** exists in more than one pool —
which of those records holds the grant.

It only ever reports on the caller's own identity, so it discloses nothing about anyone
else and cannot be used to find out who is staff.

## Related

- [Billing & plans](../workspace-and-billing/billing-and-plans/overview.md)
- [Single sign-on (SAML)](../enterprise/sso.md)
