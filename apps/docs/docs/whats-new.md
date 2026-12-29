---
sidebar_position: 12
slug: /whats-new
title: What's New
description: The features Aglyn shipped most recently, grouped by area with links into the docs.
---

# What's New

The features Aglyn shipped most recently, grouped by area. Each links into its section
for the how-to.

## December 2026 — one connection, several workspaces (newest)

- **[Claude and other assistants can work in several workspaces](marketing-and-automation/workflows-and-actions/claude.md#several-workspaces)**
  from one sign-in. Tick each workspace when you connect, then say which one you mean
  when you ask. Each workspace still has its own Disconnect, plan and usage.

## November 2026 — lower platform fees

- **[Platform fees](workspace-and-billing/billing-and-plans/overview.md#platform-fees)
  are lower on Starter and Pro.** Starter now takes 1% on physical goods (was 2%) and 3%
  on digital goods, recurring billing and bookings (was 5%). Pro takes nothing on
  physical goods (was 0.5%) and 1% on digital goods, recurring billing and bookings
  (was 3%). Custom still takes nothing. Stripe's card processing is billed to your own
  Stripe account as before.

## November 2026 — accounting sync

- **Accounting** — connect [QuickBooks Online](commerce-and-bookings/commerce/connect-quickbooks-online.md)
  or [Xero](commerce-and-bookings/commerce/connect-xero.md) and every paid order, refund,
  Aglyn fee and Stripe payout is posted to your books as it happens, to the accounts you
  choose: a sales receipt (or invoice and payment) per order, or one summary journal a
  day. Cash, room charges, tips, gift cards, store credit and marketplace sales each post
  the way they were paid. Set a start date to bring in earlier sales; anything the ledger
  refuses waits under **Needs attention** with its reason and a Retry button. Included
  with every plan that sells online.

## November 2026 — Aglyn 1.0

- **Messages on a quote.** [Messages with your customer](commerce-and-bookings/commerce/quotes-and-proofs.md#messages)
  — reply to a customer from the quote, in the same email conversation as the quote,
  and let them write to you on the quote page. You're notified of what they write,
  and the conversation stays with the quote through every revision. The Inbox and
  quotes share one reply box.
- **Approving a proof is deliberate, and you choose who can open it.** [What your customer sees of the proofs](commerce-and-bookings/commerce/quotes-and-proofs.md#customer-proofs)
  — before **Approve** works, your customer ticks each statement you set on the
  **Quotes** card (spelling and numbers, colors and placement, production starting on
  approval, or your own words) and types their name; the quote keeps what they
  confirmed. Turn on **Customers sign in to see and approve proofs** and a customer
  with an account on your site signs in to see the proof; customers without one keep
  the private link. See [Who can open a proof](commerce-and-bookings/commerce/quotes-and-proofs.md#proof-sign-in). **Reject with changes** is the
  other choice: what to change and a name are required, and the quote records the
  revision as rejected.
- **Card-rate processing on every sale, and no buy-now-pay-later.** [Payment methods](commerce-and-bookings/commerce/overview.md#payment-methods)
  — storefront checkout, bookings, quotes, invoices and memberships pass through
  Stripe's card rate, 2.9% + 30¢, where online sales used to carry 6% + 30¢. Klarna,
  Afterpay and Affirm are no longer offered at any checkout; cards, Apple Pay, Google
  Pay, Link, Cash App Pay, Amazon Pay and stablecoins stay.
- **Card readers by plain name.** [POS hardware](commerce-and-bookings/commerce/pos-hardware.md#buy-a-reader-from-aglyn)
  — the **Hardware** card, the register, emails and receipts name each reader by what
  it is, with its model: **Pocket reader (M2)**, **Touchscreen reader (S700)**,
  **Touchscreen reader, 4G-capable (S710)**, **Countertop reader (T600)** and
  **Countertop reader (WisePOS E)**. Your order records keep the exact model.
- **Share a dataset with all sites except some.** [Datasets](content-and-data/datasets/overview.md#who-a-dataset-is-shared-with)
  — tick the sites to leave out, and every other site shares it, including any site you add later.
- **Share media with all sites except some.** [Media](content-and-data/media/overview.md#who-an-asset-is-shared-with)
  — the same choice for a file, a selection of files, or a folder and what is inside it.
- **CRM default sharing: all sites except some.** [Default sharing for new records](content-and-data/crm/sharing.md#default-sharing-for-new-records)
  — new CRM records go to every site but the ones you leave out, including sites you add later, and
  **Apply to existing records** shares the ones you already have the same way when you choose to.
- **Share CRM records with all sites except some.** [Share records across sites](content-and-data/crm/sharing.md#all-sites-except-some)
  — share a record by hand or by a sharing rule with every site but the ones you leave out, including any site you add later.
- **Run an org automation on all sites except some.** [Org automations](marketing-and-automation/workflows-and-actions/org-automations.md#create-one)
  — tick the sites to leave out, and it runs on every other site, including any site you add later.
- **Share an email campaign with all sites except some.** [Campaigns](marketing-and-automation/email-campaigns/overview.md#campaigns-belong-to-the-organization)
  — the same choice on a campaign, from your organization's **Marketing** page, including any
  site you add later.
- **Run a built-in plugin on all sites except some.** [Where a plugin runs](guides/install-your-first-plugin.md#where-a-plugin-runs)
  — on a plugin's page, tick the sites to leave out, and every other site runs it, including any site you add later.
- **Install from the Marketplace to all sites except some.** [Choose which sites get it](guides/install-your-first-plugin.md#step-4-targeting)
  — a plugin installs for every other site, including any site you add later, and a site
  you left out can turn it back on for itself. A component, template or other per-site
  item goes onto the sites you have now, minus the ones you leave out.
- **A site's own switch stops a Marketplace plugin there.** [Plugins on one site](guides/install-your-first-plugin.md#site-plugins)
  — switching a Marketplace plugin off on a site's **Admin → Plugins** page now takes it
  off that site's published pages and its editor too. A Marketplace plugin's **Where it
  runs** card, and its listing, mark such a site **Switched off on this site** instead of
  listing it as running the plugin; see [Where a plugin runs](guides/install-your-first-plugin.md#where-a-plugin-runs).
- **Four plans: Free, Starter, Pro and Custom.** [Billing & plans](workspace-and-billing/billing-and-plans/overview.md#tiers--entitlements)
  — Pro is now the full platform: everything that was on Business, including the API
  and webhooks, A/B testing, multilingual sites, scheduled publishing, recurring billing,
  members-only content and gift cards, with unlimited pages, products, forms, workflows
  and dataset records. It grows past its included amounts through
  [add-ons](workspace-and-billing/billing-and-plans/add-ons.md) and metered usage, with
  no ceiling on seats, collaborators or datasets. Pro's fee on physical sales is now
  0.5%. Business, Scale, Advanced and Agency are no longer sold, and the plan once
  labeled Enterprise is now **Custom**, which carries white-label and
  [single sign-on](enterprise/sso.md). Prices are on
  [aglyn.com/pricing](https://aglyn.com/pricing).
- **AI credits by the block.** [AI credits](ai/ai-credits.md#the-aglyn-ai-add-on) —
  the six Aglyn AI tiers are replaced by one add-on: blocks of 5,000 credits a month, up
  to 30, on any paid plan.
- **Your logo from the start.** [Create site](getting-started/create-a-site.md#logo-and-favicon)
  takes a logo, a logo for dark backgrounds and a favicon. A new site's header and footer
  show your logo in place of its name, visitors in dark mode see the dark one, and the
  browser tab shows your favicon, or your logo when you leave that blank.
- **Aglyn is generally available.** The platform is out of beta: building and
  publishing sites, the store and point of sale, forms and the inbox, the CRM,
  media, datasets, marketing and automation are released for every workspace on
  the plans that include them.
- **A Beta label, feature by feature.** A feature that is open to use and still
  changing says so where you meet it: a **Beta** chip beside its tab, its page
  heading or its panel title in the console, and a **Beta** note at the top of
  its docs pages. Today that is [Aglyn AI](ai/overview.md),
  [Bring my site](ai/bring-my-site.md) and
  [Aglyn Assist](getting-started/aglyn-assist.md). New features will keep
  arriving this way, and the label comes off each one when it settles.
- **Rolling out, until it opens.** A feature that is not open in your workspace
  yet keeps its **Rolling out** note in the docs, and its tab stays hidden in the
  console until it is released.

## November 2026 — integrations and gift card import are permissions

- **Grant or deny each integration by permission.** Email platforms, help desks, rewards,
  sales channels, shipping labels, ad conversions, couriers, fulfillment networks, inventory
  sync, online marketplaces, after-the-sale and review services, print on demand, tax
  engines and gift card import each have
  [their own permissions](workspace-and-billing/teams-and-roles/custom-roles.md#integration-permissions),
  starting from the member's role on the site, so nobody's access changed. A control a
  member can't use is switched off and names the permission it takes.

## November 2026 — the publisher profile, published listings and payouts are permissions

- **[Marketplace publisher permissions](workspace-and-billing/teams-and-roles/custom-roles.md#marketplace-publisher-permissions)**
  — saving the workspace's publisher profile and asking for the Verified badge is
  **Edit the publisher profile**; editing, hiding and unpublishing its published
  listings, and reading their review status, is **Manage published listings**; and
  setting up where paid listings pay out is the new **Manage marketplace payouts**.
  Owners and admins keep all three, and a custom role or a per-member override can now
  hand any one of them to an editor. A control the member may not use stays on screen,
  switched off, and names the permission to ask for.

## October 2026 — datasets follow Manage data

- **[Manage data](workspace-and-billing/teams-and-roles/custom-roles.md#workspace-permissions)**
  — the permission now decides who may create, edit and delete datasets and their
  records on its own. Everyone keeps what their role gave them, and a custom role or a
  per-member override can now let a viewer edit datasets.

## October 2026 — Add-ons on your website

- **[Add-ons on the product's page](commerce-and-bookings/commerce/catalog.md#add-ons)**
  — one product page can configure a custom product, like a canopy's size, frame,
  walls and printing, with the price adding up as your customer chooses. A required
  add-on is asked before the item goes in the cart, and the order names every choice.
  Add-ons are on every plan, and each group says whether the website offers it.
- **[Price an add-on by size](commerce-and-bookings/commerce/catalog.md#price-by-size)**
  — walls can cost more on a larger canopy.
- **[More than 100 combinations](commerce-and-bookings/commerce/catalog.md#more-than-100-combinations)**
  — the product editor now says how many variants your options would make, instead
  of keeping the first 100 without a word, and points you to add-ons.

## October 2026 — Invoices

- **[Send an invoice](commerce-and-bookings/commerce/orders-and-returns.md#send-invoice)**
  — email an order's or a quote's invoice from **Invoice** in the order's dialog, or
  from the quote. An unpaid one has a **Pay** button to a
  [pay link that doesn't expire](commerce-and-bookings/commerce/orders-and-returns.md#invoice-pay-link),
  so a draft order can be paid on any day; a paid one is your customer's record. A
  quote's invoice arrives in the quote's conversation.

## October 2026 — Request a quote forms

- **[A Request a quote form](commerce-and-bookings/commerce/quotes-and-proofs.md#a-request-a-quote-form)**
  — mark a form as asking for a quote, add a **Product and options** field and a
  **[File upload](content-and-data/forms/overview.md#file-upload)** field for artwork, and
  [start a quote](commerce-and-bookings/commerce/quotes-and-proofs.md#start-a-quote-from-a-request)
  from the request in the Inbox, or from a contact, already filled in.
- **[Email the person a confirmation](content-and-data/forms/overview.md#after-someone-sends-it)**
  — a form can send the person a copy of what they sent, and the quote you send them later
  arrives in the same conversation. A quote, like a receipt, now reaches someone who
  unsubscribed from your newsletter.

## October 2026 — email a quote

- **[Email a quote](commerce-and-bookings/commerce/quotes-and-proofs.md#send)** — send a
  quote to your customer from your site, with your message, the first proof images, the
  quote as a PDF and a button to approve the proof or pay. Replies reach your business.
- **[One conversation](commerce-and-bookings/commerce/quotes-and-proofs.md#conversation)**
  — sending again or sending a new revision arrives in the same conversation in your
  customer's inbox, and a new revision's email gives them a new pay link.

## October 2026 — proofs and revisions for quotes

- **[Proofs on quotes](commerce-and-bookings/commerce/quotes-and-proofs.md#proofs)** —
  attach images, PDFs and design files (AI, EPS, PSD, SVG, TIFF) to a quote. Your
  customer sees them on the quote page and approves them under their name, or asks for
  changes with a comment and their own artwork, and you're notified either way.
- **[Proof approval before paying](commerce-and-bookings/commerce/quotes-and-proofs.md#approval-and-paying)**
  — a quote that asks for approval offers **Pay** once the current proof is approved.
  With the switch off, paying never waits.
- **[Revisions](commerce-and-bookings/commerce/quotes-and-proofs.md#revisions)** — start
  the next revision of a quote, and every earlier one is kept with its proofs, totals and
  your customer's answers.

## October 2026 — quote and invoice PDFs

- **[Quote PDFs](commerce-and-bookings/commerce/quotes-and-proofs.md#pdf)** — download a
  quote as a PDF in your site's look: your logo, contact details and primary color, the
  items and totals, your notes and terms, and the pay link to click. Your customer can
  download the same PDF from the quote page.
- **[Invoice PDFs](commerce-and-bookings/commerce/orders-and-returns.md#invoices)** —
  **Invoice** in an order's dialog now offers **Download PDF** beside **Print invoice**:
  the order's invoice as a PDF file in the same look, with whether it is paid.

## October 2026 — pay links for quotes

- **[Quote pay links](commerce-and-bookings/commerce/quotes-and-proofs.md#pay-link)** — copy
  a quote's pay link and send it to your customer. It opens the quote on your own site,
  where they pay it; the paid quote becomes an order. **Replace link** retires a link you
  sent before. Sending quotes is its own permission, **Send quotes and invoices to
  customers**.
- **Draft orders** — after paying a draft order's payment link, the buyer lands on the
  order's status page on your site instead of a page they can't open.

## October 2026 — quotes

- **[Quotes](commerce-and-bookings/commerce/quotes-and-proofs.md)** — price a customer's
  order before they buy, from the **Quotes** card on the **Orders** tab: your products with
  their options and add-ons, items typed for the job, things included at no charge, a
  discount, shipping, notes and terms, with tax worked out from your store's tax settings.
  Making and editing quotes is its own permission, **Create and edit quotes**.

## October 2026 — suppressions, lists and inbox replies are permissions

- **[Email and inbox permissions](workspace-and-billing/teams-and-roles/custom-roles.md#email-and-inbox-permissions)** —
  managing a site's suppressions, adding people to marketing lists from a site or from the
  inbox, and replying from the inbox now each have a permission. A site's admins and editors
  keep them, and a custom role or a per-member override can grant or deny each one.

## October 2026 — org automations and the workspace's domains are permissions

- **[Automation and domain permissions](workspace-and-billing/teams-and-roles/custom-roles.md#automation-and-domain-permissions)** —
  managing the organization's automations, pausing one on a site and managing the
  workspace's domains now each have a permission. Everyone keeps what their role allowed,
  and a custom role or a per-member override can grant or deny each one.

## October 2026 — installing and publishing on a site are permissions

- **[Marketplace permissions on a site](workspace-and-billing/teams-and-roles/custom-roles.md#marketplace-site-permissions)** —
  installing marketplace items into a site and publishing a site's items to the marketplace
  now each have a permission on the site. A site's admins and editors keep them, and a custom
  role or a per-member override can grant or deny either one.

## October 2026 — funnels and email campaigns are permissions

- **[Funnel and campaign permissions](workspace-and-billing/teams-and-roles/custom-roles.md#funnel-and-campaign-permissions)** —
  managing a site's funnels and running its email campaigns now each have a permission,
  **Manage funnels** and **Run email campaigns**. A site's admins and editors keep them, and a
  custom role or a per-member override can grant or deny either one.

## October 2026 — refunds, register approvals and order webhooks are permissions

- **[Order permissions](workspace-and-billing/teams-and-roles/custom-roles.md#order-permissions)** —
  refunding orders, approving a refund over the register's limit and managing order
  webhooks now each have a permission: **Refund orders**, **Approve refunds over the
  register's limit** and **Manage order webhooks**. As before, an admin of the site who
  works across the whole workspace holds them and someone added to just one site doesn't,
  and a custom role, a per-member override or the site can now grant or deny each one.

## October 2026 — booking payments and refunds are permissions

- **[Booking permissions](workspace-and-billing/teams-and-roles/custom-roles.md#booking-permissions)** —
  taking a booking's payment in person and refunding a booking now each have a
  permission, **Take booking payments in person** and **Refund bookings**. A site's admins
  and editors keep the first and its admins the second, and a custom role or a
  per-member override can grant or deny either one.

## October 2026 — a warning before 4G turns off

- **[The date 4G turns off, the day a charge is missed](commerce-and-bookings/commerce/pos-hardware.md#reader-4g)** —
  when a month's 4G charge for your card readers doesn't go through, everyone
  with **Manage billing** gets an email and a console notification that day. They
  say how much is due and the date 4G turns off for your stores unless the
  invoice is paid. Pay it on the **Billing** page before then and 4G stays on.

## October 2026 — 4G for card readers: who turns it on, and unpaid months

- **[Turning on 4G needs Manage billing](commerce-and-bookings/commerce/pos-hardware.md#reader-4g)** —
  4G for your Stripe Reader S710s is charged to your workspace, so turning it on
  now also needs the workspace's **Manage billing** permission. Turning it off
  still needs only **Registers and devices**.
- **[An unpaid 4G charge turns 4G off](commerce-and-bookings/commerce/pos-hardware.md#reader-4g)** —
  if a month's 4G charge is still unpaid after a grace period, 4G is turned off
  for your stores and everyone who manages billing gets an email. Pay it on the
  **Billing** page, then turn 4G on again.
- **[A deleted workspace's last month](commerce-and-bookings/commerce/pos-hardware.md#reader-4g)** —
  when a deleted workspace is removed for good partway through a month, that
  month's 4G is charged then, and 4G is turned off.

## October 2026 — Bring my site and everyone's Sequences are permissions

- **[Bring a site in](workspace-and-billing/teams-and-roles/custom-roles.md#ai-permissions)** and
  **[Manage everyone's Sequences](content-and-data/crm/sequences.md)** — bringing an
  existing site in, and managing a mailbox or sequence someone else connected, each
  have a permission now. Owners and admins keep both, and a custom role or a
  per-member override can grant or deny either one.

## October 2026 — five more workspace permissions

- **[Workspace permissions](workspace-and-billing/teams-and-roles/custom-roles.md#workspace-permissions)** —
  exporting the workspace's data, its sending domains, its business profile, its
  shared media library and deleting its shared records each have a permission now.
  Everyone keeps what their role gave them, and a custom role or a per-member override
  can grant or deny any of them.

## October 2026 — payment methods and shipping apps are permissions

- **[Order permissions](workspace-and-billing/teams-and-roles/custom-roles.md#order-permissions)** —
  changing a store's payment methods and connecting its shipping apps now each have a
  permission, **Manage payment methods** and **Connect shipping apps**. A site's admins
  keep them, anyone with **Manage orders** still sees both cards, and a custom role or a
  per-member override can grant or deny either one.

## October 2026 — editing together follows Edit site content

- **[Edit site content decides who edits a site](workspace-and-billing/teams-and-roles/custom-roles.md#site-permissions)** —
  editing alongside others in the Besigner and the edit bar on the live site now
  follow the **Edit site content** permission on that site. An editor of the whole
  workspace given **Viewer** access to one site no longer edits there unless the site
  grants them the permission.

## October 2026 — orders and gift cards are permissions

- **[Order permissions](workspace-and-billing/teams-and-roles/custom-roles.md#order-permissions)** —
  working a store's orders and issuing gift cards now each have a permission,
  **Manage orders** and **Issue gift cards**. A site's admins and editors keep them,
  and a custom role or a per-member override can grant or deny either one.

## October 2026 — the site roles are permissions you can adjust

- **[Site permissions](workspace-and-billing/teams-and-roles/custom-roles.md#site-permissions)** —
  editing a site's content, publishing it, seeing its orders and webhooks, and managing
  its settings are now four permissions. Each site role still starts with exactly what
  it had, and a custom role or a per-member override can now grant or deny any of them,
  so you can let one trusted Author publish, or keep an Editor out of the order book.

## October 2026 — walk-ins and stays are permissions

- **[Reservation permissions](workspace-and-billing/teams-and-roles/custom-roles.md#reservation-permissions)** —
  booking a walk-in, changing a stay's guests, and editing, checking in and
  canceling stays now each have a permission, **Book walk-ins and change guests**
  and **Manage reservations**. Everyone keeps the access their role on the site gave
  them, and a custom role or a per-member override can now grant either one, so the
  staff at your check-in window can book walk-ins without being editors.

## October 2026 — a waiver on the customer display stays until it's signed

- **[Nothing to open or close](commerce-and-bookings/commerce/waivers.md#on-the-customer-display)** —
  a waiver you send to the customer display at check-in stays there however long the
  rider takes to read it, until they sign or you show something else on the display.
  There's no timer: the display is paired to your store, and that's what lets the
  rider sign on it.

## October 2026 — waivers matched by the birth date on a contact

- **[A rider matched by their contact's birth date](commerce-and-bookings/commerce/waivers.md#how-a-rider-is-matched)** —
  at check-in, when a customer's email matches no waiver and their contact record on
  the site has a birthdate, their waiver is found by their name and that birth date,
  without asking them. **Find by name** is still there for everyone else.

## October 2026 — waivers: clearer e-signature consent and a copy to download

- **[Signing electronically](commerce-and-bookings/commerce/waivers.md#signing-electronically)** —
  the consent signers agree to now comes before the signature, covers any minors they
  list, says what they need and how to get a paper copy, change their email or withdraw,
  and names your business's contact. The signing page shows your contact, the signed
  copy email repeats it, and every signer can download their signed copy when they
  finish: a button on their own phone, a code to scan at your window or display.

## October 2026 — accept the terms of sale for a reader bought in person

- **[The terms of sale, accepted at the booth](commerce-and-bookings/commerce/pos-hardware.md#bought-from-us-in-person)** —
  when you buy a card reader from Aglyn in person, you accept its terms of sale on
  the register's customer display or the tablet the staff hand you, before you pay.
  Every receipt for it says which terms the sale is made under.

## October 2026 — return a card reader order shipped to you

- **[Request a return of an order shipped to you](commerce-and-bookings/commerce/pos-hardware.md#buy-a-reader-from-aglyn)** —
  once a card reader order has shipped, select **Request a return** on it on the
  **Hardware** card, as for a reader bought in person. Aglyn's team arranges it,
  refunds the items and their tax once it's back, and emails you what was refunded.
- **The Stripe Reader S710** on the Hardware card no longer says it comes with its
  own 4G: 4G needs Stripe's cellular service, which is billed monthly for each reader.

## October 2026 — card reader sale records keep the buyer's name and address

- **[Who bought each reader, on Aglyn's record of the sale](commerce-and-bookings/commerce/pos-hardware.md#hardware-purchase-records)** —
  as a reseller of Stripe's readers, Aglyn now keeps the buyer's name and address
  on its record of each card reader sale, online or in person, for the record's
  seven years, including after the buyer closes their account. Their email, phone
  and tracking are still removed from the order when they do.

## October 2026 — card readers bought at an event

- **[Your store's address at the booth](commerce-and-bookings/commerce/pos-hardware.md#bought-from-us-in-person)** —
  when you buy a card reader from Aglyn at an event and your store has no address
  for card readers yet, Aglyn's staff can enter it with you and add the reader to
  your store there and then. It is saved to your store just as the **POS devices**
  card saves it, and a store that already has an address keeps it. You can still
  add it yourself later instead.
- **The Hardware card** no longer notes that Stripe may stop selling the BBPOS
  WisePOS E.

## October 2026 — narrowing per site is a permission setting

- **[Follow the site role, or keep the permission](workspace-and-billing/teams-and-roles/custom-roles.md#site-access-narrows)** —
  each permission a site can narrow (the point of sale, waivers and AI ones) now has
  a setting for sites where an editor of the whole workspace has **Viewer** or
  **Author** access: **Follow the site role** or **Keep this permission**. Set it on a
  custom role, or for one member in their **Permissions** card. Left on **Inherit**,
  nothing changes: the register and waivers follow the site role and AI is kept.

## October 2026 — reviews of products sold in store

- **[Reviews of a product sold in person only](commerce-and-bookings/commerce/catalog.md#sell-in-person-only)** —
  still show in your store's reviews across every product, marked **Sold in
  store** and unlinked, since the product has no page. **Reviews on your site**
  in the product editor can hide them from your site instead, from the list and
  the average alike.

## October 2026 — Aglyn's own sales fold into the staff tax return

- **[Aglyn's own sales fold into Items 1–2](staff-console/sales-tax-return.md#what-the-figures-are-made-of)**
  *(Aglyn staff only)* — on the staff **Sales tax return**, card readers sold from the hardware shop and
  everything sold from Aglyn's own stores, in person or online, are added to Items 1
  and 2 automatically, each sale once. **Items 1–2 by source and state** beside the
  figures shows what they are made of, and **Aglyn's own stores** lists every store's
  sales. There are no lines left to add by hand.

## October 2026 — waivers matched by name and date of birth

- **[A rider matched by name and date of birth](commerce-and-bookings/commerce/waivers.md#how-a-rider-is-matched)** —
  at check-in, a customer is matched to a waiver by their email first and, when no
  waiver was signed with it, by their full name and date of birth together,
  including a minor a parent signed for. A name alone never counts. When the
  register can't tell, it says **Waiver not matched — check by name**, and **Find by
  name** checks a date of birth and opens the signatures search on the name.

## October 2026 — change a stay's guests

- **[Change how many guests a stay is for](commerce-and-bookings/commerce/pos-operations.md#check-in-at-the-window)** —
  after a stay is booked, **Guests** on the **Reservations** card, on
  **Today's check-ins** and in the register's **Check in** window changes its
  count, up to what the resource sleeps. When the stay is checked in per guest,
  the day's check-ins follow, and a guest already checked in always stays.

## October 2026 — choose what the kiosk offers

- **[Offer on the kiosk](commerce-and-bookings/commerce/catalog.md#offer-on-the-kiosk)** —
  each product has its own **Offer on the kiosk** switch under **At the
  register**, and a product with options lets you pick which variants the kiosk
  offers. Products you keep off the kiosk still sell at the register, in the
  Aglyn POS apps and on your site.

## October 2026 — permissions decide the register, the hardware shop and three settings

- **[A site's access narrows its register and waivers](workspace-and-billing/teams-and-roles/custom-roles.md#site-access-narrows)** —
  an editor of the whole workspace you give **Viewer** or **Author** access to one
  site no longer works that site's register or its waivers, and keeps both
  everywhere else. **Permissions** beside them on the site's **Users** card gives
  either back for that site alone.
- **[The register follows its permission alone](commerce-and-bookings/commerce/pos-and-reservations.md#who-can-do-what-at-the-register)** —
  **Use the point of sale** and its finer permissions decide who works the
  register, on their own. Owners, admins and editors keep exactly what they had,
  and a site viewer you grant the register in a custom role or for one member can
  now ring sales, run a shift and print receipts.
- **[Buy hardware without the register](commerce-and-bookings/commerce/pos-hardware.md#who-can-buy-hardware)** —
  **Buy point of sale hardware** can be allowed for someone who doesn't work the
  register, such as a bookkeeper. They see the **Hardware** card and the site's
  orders on **Products → Point of sale**, and can check out.
- **[API keys, privacy requests and holds have permissions](workspace-and-billing/teams-and-roles/custom-roles.md#api-keys-privacy-and-holds)** —
  **Manage API keys**, **Privacy requests** and **Holds and reviews** decide those
  settings sections. Owners and admins hold them by default, as before, and a
  custom role or a per-member override can grant or take each one.
- **[A saved logo reaches your card readers straight away](commerce-and-bookings/commerce/pos-hardware.md#reader-start-up-screen)** —
  saving a new logo on your organization profile or white-label brand sends it to
  every store's readers at once, without waiting for the next refresh.
## October 2026 — stays checked in per guest

- **[One check-in per guest](commerce-and-bookings/commerce/pos-operations.md#check-in-at-the-window)** —
  a resource can check its stays in one guest at a time, each with their own
  wristband, or once per stay as before. **Stays at check-in** on **Today's
  check-ins** sets every stay at once.
- **[How many guests](commerce-and-bookings/commerce/pos-and-reservations.md#reservations)** —
  the Reservation widget and walk-ins take an optional guest count, up to what
  the resource sleeps.

## October 2026 — waivers on your own site, your own adult age

- **[Every signed waiver follows your retention period](commerce-and-bookings/commerce/waivers.md#keeping-signed-waivers)** —
  each signed waiver is kept for the years you set (7 to start), counted from the
  last day it covers or from the youngest rider coming of age, then deleted with
  its signature and paper photo. Its record shows **Kept until**, and changing the
  period applies to waivers already signed within the hour.
- **[Share links open on your site](commerce-and-bookings/commerce/waivers.md#share-it-before-riders-arrive)** —
  a waiver's link and QR code now open at **/sign-waiver** on your own site, with
  your header and footer, on your custom domain or your `.aglyn.app` address.
  Links you already handed out still work.
- **[An adult age for each waiver](commerce-and-bookings/commerce/waivers.md#minors)** —
  choose 18 to 21. Younger signers need a parent or guardian, and a guardian
  signs only for riders under it. Waivers you already wrote stay at 18.
- **[Signed waivers kept after an erasure request](commerce-and-bookings/commerce/waivers.md#keeping-signed-waivers)** —
  when someone who signed asks to be erased, their signed waivers are kept as your
  record for the years you set (7 to start), then deleted.
- **[Pick the waiver a Sign waiver element signs](commerce-and-bookings/commerce/waivers.md#on-your-site)** —
  the element's **Waiver** setting lists your waivers by title, so a page can
  open straight to one of them.
- **[Sign a waiver on the customer display](commerce-and-bookings/commerce/waivers.md#on-the-customer-display)** —
  at check-in, **Customer display** opens the waiver on the screen facing the
  rider, so they sign there while you keep the register.

## October 2026 — passes for a day, and rain checks

- **[Sell passes for a day the buyer picks](commerce-and-bookings/commerce/pos-operations.md#check-in-at-the-window)** —
  turn on **Ask the buyer which day** under a product's **Check-in**, and the
  product page offers an optional date. The pass is due at the window on that
  day; without one, it is for the day it is bought, as before.
- **[Rain checks](commerce-and-bookings/commerce/pos-operations.md#check-in-at-the-window)** —
  move a pass nobody has used yet to a later day, or leave it open for any
  later day, from the register's check-in or **Today's check-ins**. Each one
  records who gave it and the day it was on, and can be undone.

## October 2026 — day totals, campground units and walk-ins

- **[Every refund in the day totals](commerce-and-bookings/commerce/pos-operations.md#day-and-event-totals)** —
  a register sale refunded from its order in **Commerce → Orders**, or in your
  Stripe Dashboard, now counts in **Day totals** on the day the money went
  back, beside the refunds given at the register.
- **[Choose when "Only 2 left" shows](commerce-and-bookings/commerce/pos-and-reservations.md#several-identical-units)** —
  a resource with several units, such as RV hookups, has a **Show “Only N left”
  at** setting for the Reservation widget's scarcity line. It starts at 3, as
  before; 0 never shows it.
- **[Clearer walk-in refusals](commerce-and-bookings/commerce/pos-and-reservations.md#several-identical-units)** —
  a walk-in needs a plan that includes reservations, as online bookings do, and
  a member whose role can't book one is told which roles can.

## October 2026 — cards taken offline settle like cards taken online

- **[Cards taken offline in the Aglyn POS app](commerce-and-bookings/commerce/pos-operations.md#cards-taken-offline-in-the-aglyn-pos-app)**
  carry the same fee as a card taken online, can be refunded from the order, and
  have their chargebacks matched to the order. A declined one is an unpaid order
  you collect at the register with the usual fee for that tender. A card set to
  pay another Stripe account is never charged into your store, and your site's
  managers are told when a card reached Stripe but its sale never synced.

## October 2026 — card readers, contacts and products, tidied up

- **[A new logo reaches your card readers on its own](commerce-and-bookings/commerce/pos-hardware.md#reader-start-up-screen)** —
  change your logo, or replace its file in your media library, and readers that
  show it get the new one within about half an hour, without opening the
  **POS devices** card.
- **[Waiver signers read "Waiver signed"](commerce-and-bookings/commerce/waivers.md#contacts)** —
  a contact a waiver signature created shows its source as **Waiver signed** in
  your contacts list, on their record and in the contact reports.
- **[New products keep their register settings](commerce-and-bookings/commerce/pos-and-reservations.md)** —
  **Quick key at the register**, modifiers and check-in are kept when you create a
  product, not only when you edit it later.
- **[Draft and archived products can't be bought online](commerce-and-bookings/commerce/catalog.md)** —
  **Buy now** refuses them, as the cart already did.

## October 2026 — sell a product in person only

- **[Sell in person only](commerce-and-bookings/commerce/catalog.md#sell-in-person-only)** —
  turn off **Sell online** on a product and it sells only at your register, kiosk,
  Aglyn POS apps and draft orders. It has no page on your site, stays out of product
  grids, search, the sitemap, carts and checkout, and out of every shopping feed,
  marketplace and delivery app. The products list marks it **In person only**.

## October 2026 — one permission catalog for custom roles

- **[Custom roles cover plugin permissions](workspace-and-billing/teams-and-roles/custom-roles.md#create-a-custom-role)** —
  a custom role can now grant or deny the permissions plugins add, such as
  **Use the point of sale**, beside the organization's own. Each is listed
  while its plugin is on for the workspace, and the server enforces what the
  role says.
- **[A grouped, searchable role editor](workspace-and-billing/teams-and-roles/custom-roles.md#create-a-custom-role)** —
  permissions are grouped by area and by plugin, with a search box, and each is
  **Allow**, **Deny** or **Inherit**, with a switch to set a whole group at once.
- **[Permissions for one member](workspace-and-billing/teams-and-roles/custom-roles.md#per-member-overrides)** —
  allow or deny any permission for one person, over their role and custom role,
  from the **Permissions** card on their Team page or the roster's new
  **Permissions** column. Each permission shows its final verdict and whether it
  comes from the role, the custom role or this member, and every change is
  recorded in the activity log.
- **[Finer point of sale permissions](commerce-and-bookings/commerce/pos-and-reservations.md#who-can-do-what-at-the-register)** —
  **Use the point of sale** now splits into six permissions you can set in a custom
  role or for one member: sell, refunds and returns, discounts, the cash drawer and
  shifts, registers and devices, and buying hardware. Each follows **Use the point
  of sale** until you set it, so nobody's access changes until you narrow it.
- **[The console follows each permission](workspace-and-billing/teams-and-roles/custom-roles.md#create-a-custom-role)** —
  the Team page, the custom roles card and the organization settings now show and
  hide their controls by the permission each one needs, not by the member's role, so
  a custom role that allows **Manage members** or **Organization settings** works in
  the console as it does on the server. **[Waivers](commerce-and-bookings/commerce/waivers.md)**
  follow **Collect waivers** and **Manage waivers** the same way, so staff at the
  window can take waivers without an editor role.
- **[Per-site permissions for collaborators](workspace-and-billing/teams-and-roles/overview.md#collaborator-ai-access)** —
  a site's **Users** card opens each collaborator's **Permissions** on that site,
  every per-site permission (AI's two among them) set to **Allow**, **Deny** or the
  site role's default.

## October 2026 — digital waivers, signed before riders arrive

- **[Waivers](commerce-and-bookings/commerce/waivers.md)** — write your waiver once,
  in your own words, and riders sign it on their phones from a link or QR code, from
  a **Sign waiver** element on your site, or on a tablet you hand them at the window.
  A parent or guardian signs for riders under 18, a signature lasts the visit, a
  season or a number of days, and every signer gets a signed PDF by email. Record
  paper waivers with a photo, find anyone by name, email or day, and export them all
  as a spreadsheet. At **Check in**, each customer shows whether their waiver is
  signed for today, with a button to sign it there.

## October 2026 — hardware purchase records survive a workspace deletion

- **[Records of your hardware purchases](commerce-and-bookings/commerce/pos-hardware.md#hardware-purchase-records)** —
  Aglyn now keeps its record of each card reader sale after the workspace that
  bought it is deleted, as tax law requires: the items, amounts, tax, and the
  state, ZIP code and country it shipped to, with no name, email, phone or
  street address. When the person who placed an order closes their account,
  their details come off the order and the workspace keeps the rest.

## October 2026 — check people in at the window, with wristbands

- **[Check-in at the window](commerce-and-bookings/commerce/pos-operations.md#check-in-at-the-window)** —
  mark a day pass, camping or parking as **Needs check-in**, with how many
  people one item admits. At the register, tap **Check in**, look the customer
  up by name, email, phone or order number, and check each person in with an
  optional wristband number and color, whether they bought online or at the
  window. Guests whose stay covers the day are there too. **Commerce → Orders
  → Today's check-ins** lists who is expected and who is in, to sort, export
  or print.

## October 2026 — several identical units in one reservation resource

- **[Several identical units](commerce-and-bookings/commerce/pos-and-reservations.md#several-identical-units)** —
  a reservation resource can now hold several of the same thing, such as 12 RV
  hookups. Set **Spots or units available** and each night takes that many
  stays. The **Reservations** card shows the units left on each of the next
  14 nights, the Reservation widget says "Only 2 left" when a few remain, and
  two guests can't both book the last one.

## October 2026 — one total for the day across every register

- **[Day and event totals](commerce-and-bookings/commerce/pos-operations.md#day-and-event-totals)** —
  when several staff take payments on their own registers, **Commerce → Orders
  → Day totals** adds up the whole day, or an event of up to 31 days: sales,
  tips, tax and refunds, split by tender, by register and by cashier, every
  drawer's expected and counted cash, and each shift. Export it as a
  spreadsheet or print it on your receipt printer.

## October 2026 — no platform fee on cash at the register

- **[Platform fees at the register](commerce-and-bookings/commerce/pos-and-reservations.md#platform-fees-at-the-register)** —
  cash, gift card and store credit payments at the register now carry no
  platform fee, and nothing for them is added to your monthly invoice. Card
  and charge-to-room payments carry your plan's rate as before. A split sale is
  charged only on those parts, and cash sales rung while the register was
  offline carry no fee either.

## October 2026 — build a client's site on one phone screen

- **[The client build screen](staff-console/overview.md#client-build-screen)** —
  staff building a site for a prospect, at a booth or on a doorstep, do it all on
  one screen from their phone: the business details, a domain (the free address,
  one they already have, or one to buy later, with its first-year and renewal
  price), the owner's photos by QR code, the site built by Aglyn AI's guided start
  (or the starter site), and the preview sent to the owner by text and email once
  the site is published. It picks up where it left off after a reload.

## October 2026 — more of the console says what to set up first

- **[Self-service kiosk](commerce-and-bookings/commerce/pos-and-reservations.md#self-service-kiosk)** —
  pairing a kiosk now says what it still needs to take payment: Stripe, a card
  reader on its register, or paying at the counter turned back on, each with a
  link to where you fix it.
- **[Payment methods](commerce-and-bookings/commerce/overview.md#payment-methods)** —
  while Stripe isn't connected, the card says so once, with a link to the
  **Payments** card above it.
- **[Finish your store](ai/start-with-ai.md)** — after an AI-built store, the
  payments step reads whether your Stripe account already takes payments and
  marks itself done.
- **[Deal line items](content-and-data/crm/deals.md#line-items)**,
  **[AI credits](ai/ai-credits.md#see-your-credits)**,
  **[Write copy for products](ai/products-with-ai.md#write-copy-for-many-products)**
  and the organization's **New overlay** and **New experiment** buttons now say
  why they're unavailable — a plan without the store or without AI credits, no
  products listed, or no sites yet — instead of disappearing or going gray
  without a word.

## October 2026 — a client's workspace is comped as it is created

- **[Build a site for a client](staff-console/overview.md#build-for-a-client)** —
  staff creating a workspace for a prospect turn on **Build for a client** in the
  create dialog, pick the tier and write the note, and the workspace is born
  already comped and recorded in the Audit Log. One step where there were two.

## October 2026 — the console says what to set up first

- **[Taking payment](commerce-and-bookings/commerce/pos-and-reservations.md#taking-payment)** —
  when your store's Stripe account isn't connected yet, the register's card
  buttons stay on screen grayed out, with a note linking to **Payments**,
  instead of disappearing. Draft orders, reservations and paid booking
  services say the same before you rely on them.
- **[Shipping labels](commerce-and-bookings/commerce/shipping-labels-and-live-rates.md#ship-from)** —
  **Buy label** says to add the address you ship from, with a link to
  **Shipping & delivery**, rather than refusing after you press it.

## October 2026 — your help desk sees every buyer's orders

- **[Help desks](commerce-and-bookings/commerce/help-desks.md)** — connect your own
  Gorgias, Re:amaze, Kustomer, Gladly or Richpanel account, and each customer who
  ordered from your site arrives there with their recent orders and a link to each
  one, so agents answer with the order in front of them. Turn on one switch and
  contact form messages open as new tickets too.

## October 2026 — your stock system and your store, in step

- **[Inventory and ERP sync](commerce-and-bookings/commerce/inventory-and-erp-sync.md)** —
  connect your own Cin7 Core, inFlow Inventory or Ordoro account, with Brightpearl
  joining as it is set up. Stock counts follow whichever side you say is right,
  products come into your store from it (or go the other way), and paid orders arrive
  there as sales orders, each once, with anything it could not take listed for you to
  send again.

## October 2026 — Flexport fulfills your orders

- **[Fulfillment networks](commerce-and-bookings/commerce/fulfillment-networks.md#flexport-connect-with-your-api-token)** —
  connect your own Flexport account with an API token, and paid orders go to its
  warehouses to pick, pack and ship. Each parcel comes back to the order with its
  tracking, and canceling an order cancels it at Flexport too.

## October 2026 — print on demand with Printful and Printify

- **[Printful and Printify](commerce-and-bookings/commerce/print-on-demand.md)** —
  connect your own Printful store or Printify shop, import its products with their
  variants, prices and photos, and every paid order for them is sent to be made and
  shipped. Tracking lands on the order as the service ships, each order shows what
  the service charged against what your buyer paid, test orders stay drafts, and a
  canceled or fully refunded order is canceled at the service too.

## October 2026 — your own Smile.io or Yotpo Loyalty account

- **[Smile.io and Yotpo Loyalty](commerce-and-bookings/commerce/connect-smile-io-or-yotpo.md)** —
  already run a loyalty program? Connect your own account and every Aglyn order earns
  points there, refunds take them back, and customers spend that balance at checkout
  and at the register. One program at a time, so nobody is rewarded twice; anything
  the account could not take waits on the card with a Send again button.

## October 2026 — store settings, a page each

- **[Store settings](commerce-and-bookings/commerce/overview.md#products-hub)** — the
  store's settings are no longer one long page. Under **Settings** in the Products
  rail, **Payments**, **Checkout**, **Taxes**, **Shipping & delivery**,
  **Notifications** and **Point of sale** each have a page of their own, and
  **Sales channels** and **Integrations** appear once something is connected there.
  Workspace settings and your account group their sections the same way, with
  **Data & compliance** and **Danger zone** set apart.

## October 2026 — dropship suppliers get cart orders

- **[Dropship suppliers](commerce-and-bookings/commerce/dropship-suppliers.md)** —
  orders placed through the cart now reach your suppliers too, not only Buy-button
  orders. Each supplier is sent just its own items with a link to record the
  tracking, so an order shared between suppliers ships in parts. A new setup guide
  walks through adding a supplier, assigning products and signed webhooks.
- **[Discounts and coupons](commerce-and-bookings/commerce/discounts-and-coupons.md)** —
  switch a discount on or off from its row on the **Discounts** card, including the
  ones you imported or Aglyn AI proposed, which start switched off.

## October 2026 — translate your site with Weglot

- **[Weglot translation](building-sites/multilingual/weglot.md)** — already use
  Weglot? Switch it on for a site, paste your Weglot API key and choose your
  languages. Visitors get a language switcher that matches your theme (or Weglot's
  own), and the script never holds up the page's first view. Translations are for
  visitors: they are not indexed as separate pages, so use locale variants for
  languages that need to rank. Business and above.

## October 2026 — server-side ad conversions

- **[Server-side ad conversions](marketing-and-automation/analytics/connect-conversions-api.md)** —
  connect the Meta Conversions API, the TikTok Events API or the Pinterest
  Conversions API and purchases and leads are also sent from the server, for
  visitors who allow advertising, paired with the browser tag so each is counted once.

## October 2026 — your own TikTok and Pinterest tags

- **[Ad tracking](marketing-and-automation/analytics/ad-tracking.md)** — your Meta
  pixel, TikTok pixel, Pinterest tag, Google Ads and LinkedIn tags now run on your
  site, for visitors who allow advertising, and report product views, add-to-carts,
  checkouts, purchases and leads.

## October 2026 — Trustpilot review invitations

- **[Trustpilot](commerce-and-bookings/commerce/review-platforms.md#trustpilot)** —
  paste your Trustpilot invitation address and each customer who agreed to your
  marketing email is invited to review your store once their order ships, or once
  it arrives: one order email is blind-copied to Trustpilot, once per order, never
  for a test, canceled or refunded order. Prefer the API? Paste your Trustpilot API
  key instead, or send shipped orders to [Yotpo Reviews](commerce-and-bookings/commerce/review-platforms.md#yotpo-reviews)
  with your own keys. Your store's own product reviews stay on your product pages.

## October 2026 — live chat with Tidio or LiveChat

- **[Live chat](building-sites/live-chat.md)** — chat with your visitors through your
  own Tidio or LiveChat account. Paste the key from its install code, choose the pages
  it shows on, and a chat button appears on your site. The chat loads only when a
  visitor presses the button, so it never slows your pages; you can also have it load
  with the page for visitors who allowed analytics. Included on every plan.

## October 2026 — shipping cost on a hand-entered shipment

- **[Shipping cost](commerce-and-bookings/commerce/orders-and-returns.md#fulfillment)** —
  the Fulfill items panel takes an optional shipping cost for a shipment you enter by
  hand, in your store's currency, one per shipment. A Faire order sends it to Faire as
  the shipping you paid, the same way a label bought in Aglyn already does.

## October 2026 — a self-service kiosk

- **[Self-service kiosk](commerce-and-bookings/commerce/pos-and-reservations.md#self-service-kiosk)** —
  pair a tablet to a register and let customers order themselves: products by
  category with their sizes and modifiers, the total with tax, a tip, and payment on
  the register's card reader, or an order number to pay at the counter. Orders sent
  to the counter wait on the register under **Kiosk orders**. An idle kiosk clears the
  customer's order and details, and staff unlock it with their register PIN.
- **[Pair from POS devices](commerce-and-bookings/commerce/pos-and-reservations.md#customer-display)** —
  each register on **Products → Point of sale → POS devices** now has its own **Pair display**
  button for a customer display or a kiosk, and a site with no register yet gets an
  **Add a register** button there and on the register page.

## October 2026 — buy online, pick up in store, and local delivery

- **[Pick up in store](commerce-and-bookings/commerce/pickup-and-local-delivery.md#set-up-pickup)** —
  turn on pickup for any of your locations, with its hours and arrival instructions,
  and buyers choose where to collect at the cart. The order's stock is reserved and
  sold at that location, and the buyer is emailed when you mark it ready.
- **[Local delivery](commerce-and-bookings/commerce/pickup-and-local-delivery.md#set-up-local-delivery)** —
  deliver orders yourself: zones by postal code, each with its own fee, minimum order
  and free-over amount, and delivery times buyers book at the cart.
- **[Pickup & delivery queue](commerce-and-bookings/commerce/pickup-and-local-delivery.md#queue)** —
  a card on the Orders page lists what to prepare, what is ready, and what is out for
  delivery, per location, with each order's next step one click away.

## October 2026 — the register keeps selling offline

- **[Selling while offline](commerce-and-bookings/commerce/pos-operations.md#selling-while-offline)** —
  when the connection drops, the register keeps ringing cash sales from the catalog and
  tax rate it saved, prints the receipt, and syncs each sale once when the connection
  returns, in the shift it was rung in. Stock that went short meanwhile is flagged on
  the order and in the register. Card tenders, gift cards, store credit, rewards and room charges are
  off while offline.

## October 2026 — rewards, referrals and store credit

- **[Rewards](commerce-and-bookings/commerce/rewards-and-referrals.md)** — your store's
  own loyalty program, under **Products → Promotions**. Customers earn points on every
  order, online and at the register, and spend them with their rewards code in the cart
  or with the new **Rewards** tender at the register. Refunds take earned points back
  and give spent rewards back.
- **[Referrals](commerce-and-bookings/commerce/rewards-and-referrals.md#referrals)** —
  members share a referral code that takes money off a friend's first order and earns
  the member store credit when that order is paid.
- **[Store credit](commerce-and-bookings/commerce/rewards-and-referrals.md#members-and-store-credit)** —
  give any customer store credit by hand, beside your gift cards, and see every member's
  balance and history.

## October 2026 — your own email platform, kept in step

- **[Mailchimp, Klaviyo and Omnisend](marketing-and-automation/email-campaigns/email-platforms.md)** —
  connect your own account to a site with its API key and your contacts stay in
  step both ways: everyone the site may market to is added with their name, tags and
  order history, an unsubscribe on either side reaches the other, and Klaviyo and
  Omnisend receive your started checkouts and orders for their abandoned-cart and
  post-purchase flows. A sync log under each connection shows what ran and anything
  that needs you.

## October 2026 — your own tax service

- **[Avalara AvaTax and TaxJar](commerce-and-bookings/commerce/tax-services.md)** —
  connect your own AvaTax or TaxJar account and checkout and the register charge the
  sales tax it calculates, with product tax codes and exempt customers. Paid orders,
  refunds and register returns are recorded in your account. If the service does not
  answer in time, the sale is taxed at your own rates and the order says so. You remain
  responsible for registering, filing and paying your sales tax.

## October 2026 — bookings in the API

- **[Bookings over the API](/api/resources/bookings)** — read a site's bookings with
  a key that has the new `bookings:read` scope: the service, the time and time zone,
  the guest, what they paid and refunded, and whether they checked in. List them by
  status or service, or read one by id, to copy appointments into a calendar, a CRM
  or a spreadsheet.

## October 2026 — a font picker, your own fonts, and faster fonts on every site

- **[Font picker](building-sites/theme-builder/edit-your-theme.md#fonts)** — browse every
  Google font in the theme editor, with search, style filters, previews in your own
  site's words, pairing suggestions for headings and body text, and the download size
  each choice adds to your pages.
- **[Upload your own font](building-sites/theme-builder/edit-your-theme.md#upload-your-own-font)** —
  add WOFF2, WOFF, TTF or OTF files to your media library from the theme editor. Each
  file's license is checked, it is converted and trimmed for the web, and uploading the
  same weight again replaces it.
- **[Fonts load the way your text uses them](building-sites/theme-builder/edit-your-theme.md#set-colors-and-fonts)** —
  your published site now loads each font at the weights its headings and body text
  use, from your own address, as the smallest set of files. Text that shows before a
  font arrives is sized to match it, so the page no longer shifts when the font swaps
  in.

## October 2026 — sell on Google, Meta, TikTok, Pinterest, Snapchat and Microsoft

- **[Sales channels](commerce-and-bookings/commerce/sales-channels.md)** — a product
  feed for each of Google (Shopping, free listings and YouTube), Meta (Facebook and
  Instagram), TikTok, Pinterest, Snapchat and Microsoft Shopping, in the format each
  channel asks for, under **Products → Sales channels**. Every variant is
  listed with its own photo, price in your store's currency, sale price, stock,
  brand, barcode, part number, condition, Google category and shipping, with no limit
  on catalog size. Each card has its channel's setup steps and a private address you
  can replace, and **Check products** lists what each feed leaves out and why.
- **[Brand, barcode and category](commerce-and-bookings/commerce/sales-channels.md#brand-barcode-and-category)** —
  a new **Shopping channels** section in the product editor, with store-wide defaults
  for what a product leaves blank.

## October 2026 — wallets and pay later on your own domain

- **[Payment methods](commerce-and-bookings/commerce/overview.md#payment-methods)** —
  Apple Pay, Google Pay and Link now show on your own domain, because Aglyn registers
  it with Stripe when you connect it. A new **Payment methods** card in commerce
  settings turns Klarna, Afterpay, Affirm, Cash App Pay, Amazon Pay and the wallets
  on or off, shows what each needs and its limits, and asks Stripe to enable them on
  your payout account. Stablecoin payments can be turned on when the platform offers
  them.

<!--
  AGL-3644 — Delivery apps are built and hidden until a deployment holds a partner
  account with DoorDash, Uber Eats or Grubhub and sets its DELIVERY_APPS_* variables
  on the console. This entry is held unpublished, like the guide it links
  (`unlisted: true`): once a service is configured on aglyn.com, remove this
  comment's markers, move "(newest)" here from the top heading, and delete
  `unlisted: true` and the "Rolling out" note from
  commerce-and-bookings/commerce/delivery-apps.md.

## October 2026 — DoorDash, Uber Eats and Grubhub orders at your register

- **[Delivery apps](commerce-and-bookings/commerce/delivery-apps.md)** — link your own
  DoorDash, Uber Eats or Grubhub store and take its orders at your POS register: accept
  or reject, mark ready and picked up, and each accepted order takes its items off the
  same shelf as every other sale. Send your menu from your products in one step.
-->

<!--
  AGL-3638 — Marketplaces are built and hidden until a deployment holds an app
  for at least one of Amazon, eBay, Etsy, TikTok Shop, Walmart or Faire and sets
  MARKETPLACES_TOKEN_KEY on the console. This entry is held unpublished, like the
  guide it links (`unlisted: true`): once a marketplace is configured on
  aglyn.com, remove this comment's markers, move "(newest)" here from the top
  heading, and delete `unlisted: true` and the "Rolling out" note from
  commerce-and-bookings/commerce/marketplaces.md.

## October 2026 — sell on Amazon, eBay, Etsy, TikTok Shop, Walmart and Faire

- **[Marketplaces](commerce-and-bookings/commerce/marketplaces.md)** — connect your own
  seller account and sell everywhere from one stock count. Listings follow your stock
  (and your prices, if you choose), marketplace orders come in as your orders and take
  their units off the same shelf, and the tracking goes back when you ship.
-->

<!--
  AGL-4048 — Card reader start-up screens are built and run in Stripe test mode
  only, like every card reader control, until card readers are live
  (STRIPE_TERMINAL_LIVE_ENABLED). This entry is held unpublished: once card
  readers are live on aglyn.com and staff have uploaded the default screen on
  Staff → Reader start-up screen, remove this comment's markers and move
  "(newest)" here from the top heading.

## October 2026 — your logo on your card readers

- **[Reader start-up screen](commerce-and-bookings/commerce/pos-hardware.md#reader-start-up-screen)** —
  your Stripe Reader S700, S710 and BBPOS WisePOS E can show your own logo, or
  a full-screen image of your choice, while they wait for a payment. Choose it
  on the **POS devices** card; every reader on the site picks it up within
  about ten minutes. White-label workspaces show their own logo by default.
-->

<!--
  AGL-4038 — The POS hardware shop is built and hidden until the console sets
  POS_HARDWARE_SHOP_ENABLED=true with the item prices and shipping figures, and
  card readers are live (STRIPE_TERMINAL_LIVE_ENABLED). This entry is held
  unpublished: once the shop is open on aglyn.com, remove this comment's
  markers, move "(newest)" here from the top heading, and delete the "Rolling
  out" note from commerce-and-bookings/commerce/pos-hardware.md (and the
  pointer to Stripe's own shop in its Getting a reader section, if buying from
  Aglyn replaces it).

## October 2026 — buy card readers from Aglyn

- **[Buy a reader from Aglyn](commerce-and-bookings/commerce/pos-hardware.md#buy-a-reader-from-aglyn)** —
  order Stripe card readers and accessories from the Hardware card on **Products →
  Point of sale**, including the Stripe Reader S710 handheld.
  Stripe ships them straight to you, the card shows each order's status and
  tracking, and you're emailed as it ships and arrives, with the steps to add the
  reader to a register. If the workspace is deleted, or the account that placed
  an order is closed, before the order ships, it is canceled and refunded in full.
- **[Told before you close](commerce-and-bookings/commerce/pos-hardware.md#hardware-orders-at-closure)** —
  the **Delete organization** card and the **Close your account?** dialog list
  every order that would be canceled and refunded, with its number, items and
  amount, before you confirm.
-->

## October 2026 — send a DoorDash courier for your local deliveries

- **[Couriers](commerce-and-bookings/commerce/couriers.md)** — connect your own
  DoorDash Drive account and send a DoorDash courier for any local delivery from the
  Pickup & delivery queue or the order. Get a quote, send the courier, and follow its
  progress, tracking link and arrival time on the order and your buyer's status page.
  DoorDash bills your own account; your buyers pay your delivery zone's fee as before.

## October 2026 — ShipMonk ships your orders

- **[Fulfillment networks](commerce-and-bookings/commerce/fulfillment-networks.md)** —
  connect your own ShipMonk account and paid orders go to it to pick, pack and
  ship. Items it does not stock stay with you, each parcel it ships comes back to
  the order with its tracking, canceling an order cancels it there, and your stock
  counts can follow the warehouse's. ShipBob and Amazon Multi-Channel Fulfillment
  join the same card as each is set up.

## October 2026 — the register takes every payment

- **[Split payments](commerce-and-bookings/commerce/pos-and-reservations.md#taking-payment)** —
  **Charge** opens the sale and the register takes as many payments as it needs: type
  less than the balance to split it across cash, cards, gift cards and room charges.
  The sale is paid, and its stock taken, when the balance reaches zero. **Void sale**
  hands back everything taken on it.
- **[Card readers](commerce-and-bookings/commerce/pos-and-reservations.md#card-readers)** —
  where card readers are available for your store, register a Stripe Reader S700 or
  BBPOS WisePOS E under **Products → Point of sale → POS devices** with the code it shows,
  and the customer taps, inserts or swipes there. A declined card can be retried on
  the same charge.
- **[Tips](commerce-and-bookings/commerce/pos-and-reservations.md#tips)** — turn on
  **Ask for tips at the register** and set your percentages; the customer picks a tip
  on the card reader or the customer display, or the cashier picks one. Tips are not
  counted as sales and carry no platform fee.
- **[Typed cards](commerce-and-bookings/commerce/pos-and-reservations.md#taking-payment)** —
  **Type card** takes a card that is not present, such as a phone order, in Stripe's
  own card form with its normal checks, 3-D Secure included.
- **[Gift cards at the register](commerce-and-bookings/commerce/pos-and-reservations.md#taking-payment)** —
  check a card's balance and apply it; it pays what it can and leaves the rest open.
- **[A register made for tablets](commerce-and-bookings/commerce/pos-and-reservations.md#the-register)** —
  photo tiles with stock and basket counts, **★ Quick keys** for your best sellers, a
  sheet for sizes and modifiers with the price on its **Add** button, and basket lines
  you tap to change. The products and the register sit side by side on a wide screen,
  and on a smaller one the register slides up from a bar that always shows the total.
- **[Modifiers](commerce-and-bookings/commerce/pos-and-reservations.md#modifiers)** —
  add choices such as a milk or an extra shot to a product, free or priced, required or
  optional, picked as the item is rung up.
- **[Customer display](commerce-and-bookings/commerce/pos-and-reservations.md#customer-display)** —
  pair a tablet facing the customer with a one-time code from the register. It shows
  your logo and the basket as you ring it up, and lets the customer choose their tip and
  their receipt. The [hardware guide](commerce-and-bookings/commerce/pos-hardware.md)
  covers readers, scanners, printers and the tablet.

## October 2026 — POS hardware

- **[Cloud receipt printers](commerce-and-bookings/commerce/pos-hardware.md#receipt-printers)** —
  a Star CloudPRNT or Epson Server Direct Print printer prints the register's
  receipts from any device, with no driver: pair it on the register's **Hardware**
  card, paste its URL into the printer, and every sale prints. Reprint any register
  order, and see each printer's status and recent jobs.
- **[Kitchen tickets](commerce-and-bookings/commerce/pos-hardware.md#what-prints)** — a
  printer in the kitchen, at the bar or on the packing bench prints each sale's items
  and quantities, with no prices.
- **[Cash drawer](commerce-and-bookings/commerce/pos-hardware.md#cash-drawer)** — a
  drawer plugged into the printer opens on every cash sale, including the cash part of
  a split payment, and when the shift records cash paid in, paid out or dropped.
- **[Barcode scanning](commerce-and-bookings/commerce/pos-hardware.md#barcode-scanning)** —
  scan with a tablet's or phone's camera at the register and in the product editor,
  and a USB or Bluetooth scanner works even when the search box does not have focus.
- **[Product labels](commerce-and-bookings/commerce/pos-hardware.md#product-labels)** —
  print price and barcode labels on a label printer, or download ZPL for a Zebra.

## October 2026 — running the register

- **[Running the register](commerce-and-bookings/commerce/pos-operations.md)** — the
  point of sale now runs a whole trading day. Open a **shift** with a starting float,
  record cash paid in, paid out and dropped to the safe, and close with a count: the
  **X and Z reports** show sales by tender, tips, refunds, discounts and tax, and the
  drawer's expected cash against what you counted. Staff switch in with their own
  **PIN** on a shared tablet, and every sale records who rang it. Look **customers** up
  by name, email or phone and attach them to the sale. Take **returns and exchanges** at
  the register by scanning the receipt's barcode: the money goes back the way it was
  paid, and the items go back in stock. Receipts print on an **80 mm** roll, with a
  gift receipt option.

## October 2026 — ShipStation, ShippingEasy, Pirate Ship and shipping spreadsheets

- **[Use ShipStation with Aglyn](commerce-and-bookings/commerce/use-shipstation.md)** —
  connect your store to ShipStation as a Custom Store from the new **ShipStation** card
  under **Products → Shipping & delivery**. ShipStation imports the orders you still have to ship,
  with weights, SKUs and options, and each label you buy there marks the order shipped
  in Aglyn and emails your customer the tracking link, once. Canceled and refunded
  orders follow to ShipStation on its next import.
- **[Use ShippingEasy with Aglyn](commerce-and-bookings/commerce/use-shippingeasy.md)** —
  connect your own ShippingEasy account from the new **ShippingEasy** card under
  **Products → Shipping & delivery**. Each order goes to ShippingEasy as soon as it is paid, with
  weights, SKUs and options; each label you buy there marks the order shipped in Aglyn
  and emails your customer the tracking link, once; and canceled or refunded orders are
  canceled there.
- **[Use Pirate Ship with Aglyn](commerce-and-bookings/commerce/use-pirate-ship.md)** —
  **Export for shipping** on the Orders card writes the orders still to ship as a
  spreadsheet Pirate Ship, Shippo or EasyPost reads, and **Import tracking** takes the
  tool's shipment report back: each order is marked shipped and your customer gets the
  tracking link. A tracking number already on an order is never recorded twice.

## October 2026 — order emails and a status page

- **[Order emails](commerce-and-bookings/commerce/order-notifications.md)** — customers
  now hear about every step of their order: a receipt for register sales and paid payment
  links too, an email for each package you ship with its tracking link, and emails when
  you mark an order delivered, refund it or cancel it. Each is sent once, can be designed
  under Emails, and can be switched off under Customer notifications.
- **[Order status page](commerce-and-bookings/commerce/order-notifications.md#order-status-page)**
  — every order email links to a private page on your site with the order's status,
  packages and tracking. No account needed.
- **[Resend receipt](commerce-and-bookings/commerce/order-notifications.md#resend-receipt)**
  — from any order, to the customer or to another address.

## October 2026 — shipping from a postal address

- **[Shipping](commerce-and-bookings/commerce/shipping.md)** — zones, rates and local
  pickup on a page of their own, and each inventory location now carries the postal
  address it ships from.

## October 2026 — checkout on your own site

- **[Returns](commerce-and-bookings/commerce/orders-and-returns.md#returns)** — buyers ask
  for a return from their account or the order's status page, item by item with a reason, within the window you set.
  Approve or decline it, mark it received with what goes back in stock and where, and
  refund the original payment, once. Each step emails the buyer.
- **[Ship in parts](commerce-and-bookings/commerce/orders-and-returns.md#fulfillment)** —
  fulfill some units of an order now and the rest later, each shipment with its own
  carrier tracking link, editable or cancelable.
- **[Invoices](commerce-and-bookings/commerce/orders-and-returns.md#invoices)** — print an
  order as an invoice, or save it as a PDF, beside the packing slip.
- **[Order webhooks](commerce-and-bookings/commerce/orders-and-returns.md#order-webhooks)** —
  send order and return events to your own systems, signed, retried for about a day, with
  a delivery log you can resend from.

- **[In-page checkout](guides/commerce-end-to-end.md#paying-without-leaving-your-site)** —
  shoppers pay on your store instead of being sent to Stripe's page. The Buy and
  Checkout buttons open the form in place with everything the order needs: email,
  shipping address and method when the order ships, the payment method, and a live
  total with shipping and tax. It wears your site's theme, and an order is still created
  by Stripe's confirmation, never by the browser.

## September 2026 — screens are now pages

- **[Screens are now called pages](building-sites/screens-and-layouts/screens.md)** —
  everywhere Aglyn names them: the **Pages** tab in the console, the Besigner, emails and
  notifications, Aglyn AI and these docs. Only the name changed. Nothing about your site
  does: its addresses, its content, how it publishes and your plan's limits stay exactly
  as they were, and the console's own links and the `screens` data a plugin reads keep
  their names, so nothing you built needs changing.

## September 2026 — Aglyn AI

- **[Aglyn AI](ai/overview.md)** — the assistant builds as well as answers. Describe what
  you want and it plans the work, builds it from what your site already has, and hands
  you a draft: a [page](building-sites/screens-and-layouts/generate-a-page.md), a
  [whole small site](ai/generate-a-site.md), a
  [layout](building-sites/screens-and-layouts/layouts.md#generate-a-layout-with-aglyn-ai),
  a [page template](building-sites/site-templates/templates-library.md#generate-a-page-template-with-aglyn-ai),
  a [reusable component](building-sites/components/generate-a-component-with-aglyn-ai.md),
  a [form](ai/generate-a-form.md), a
  [section on the canvas](ai/generate-section.md),
  [rewritten copy](ai/copy-assist.md), a [theme change](ai/theme-assist.md),
  [search titles and descriptions](building-sites/seo/seo-by-ai.md),
  [product copy and catalog ideas](ai/products-with-ai.md),
  [help working the CRM](ai/crm-by-ai.md), a
  [designed email or campaign](marketing-and-automation/email-campaigns/generate-with-ai.md),
  and [what your analytics mean](marketing-and-automation/analytics/insights.md).
- **[Nothing is published](ai/overview.md#drafts-only)** — every generation writes a
  draft or an unpublished version. It never flips a live page, never registers an
  address, never touches your navigation and never sends anything. You publish what you
  want, through the buttons you already use.
- **[The building rules](ai/how-aglyn-ai-builds.md)** — reuse before creating, site-wide
  regions in the layout, forms built on the Forms page and placed by reference, your
  theme's colors and spacing rather than fixed values, images from your media library
  with alt text, one main landmark and headings in order, responsive at your theme's
  breakpoints, and a measured size for every output. Every plan and every generated
  document is checked against them before you see it, and an answer that breaks one is
  re-asked rather than handed over.
- **[The plan comes first](ai/how-aglyn-ai-builds.md#the-plan-comes-first)** — a build job
  proposes what it will reuse, what it will create and why, and the screens it will
  build, with an estimate in credits. Nothing is generated until you confirm it.
- **[The Aglyn AI add-on](workspace-and-billing/billing-and-plans/add-ons.md#aglyn-ai)** —
  bought once for the workspace on any paid plan, it widens your monthly band of
  [AI credits](ai/overview.md#credits-and-caps) rather than adding a second meter.
  Starter gains a band it did not have; Free workspaces generate against their monthly
  allowance and are never billed; Enterprise carries it by agreement.
- **[Allotments, usage and model choice](ai/ai-allotments.md)** — give one member, one
  site collaborator or one whole site its own monthly share of the pool, hard or soft,
  so one client site cannot spend what everyone else was counting on. Everyone sees their
  own usage while they work and can pick which model answers, or leave it on **Auto**.
- **[AI off for one site](ai/overview.md#switch-ai-off-for-one-site)** — a site admin can
  switch AI off for one site without touching the workspace's add-on, credits or other
  sites.

Drafting an automation from a description is **not** part of this release — see
[Explain automations with AI](ai/automations-with-ai.md#draft).

## September 2026 — the CRM

- **[The CRM is included from Starter](content-and-data/crm/overview.md#what-each-plan-includes)** —
  every part of it, from leads and contacts to companies, deals, tasks, reports, fields
  and settings, comes with a paid plan, and Free includes none of it. On Free the
  **CRM** tab stays in the navigation, with every section shown locked beside the
  upgrade notice. Capture does not depend on the plan: forms, sign-ups, orders and
  bookings still update the people your workspace holds, and exporting them or erasing
  a person on request is under
  [Settings → Privacy](workspace-and-billing/signing-in-and-sessions.md#privacy-requests)
  on every plan. On a paid plan, records past your band now bill as
  [overage](workspace-and-billing/billing-and-plans/overview.md#crm-records) on the
  monthly invoice.
- **[AI assist past the included band](workspace-and-billing/billing-and-plans/overview.md#assist-overage)** —
  on a paid plan the assistant now keeps answering once your included credits are used,
  and the extra credits are billed at your plan's per-1,000 rate on the monthly invoice.
  A switch under **Billing → Usage → AI assist overage**, **Stop AI assist at the
  included band**, stops it there instead; it is off unless you choose it.
- **[The CRM hub](content-and-data/crm/overview.md)** — what was
  the **Contacts** tab is now **CRM**: one tab, seven sections at `…/crm/<section>`.
  [Contacts](content-and-data/crm/contact-record.md) get their own record pages and
  can be added by hand; [leads](content-and-data/crm/leads.md) are worked and
  converted into a contact, a [company](content-and-data/crm/companies.md) and a
  deal; the [deals pipeline](content-and-data/crm/deals.md) is a board with a
  weighted forecast; [tasks](content-and-data/crm/tasks.md),
  [reports](content-and-data/crm/reports.md) and
  [custom fields](content-and-data/crm/custom-fields.md) each have a section. The
  list gains [CSV import](content-and-data/crm/import.md),
  [bulk actions](content-and-data/crm/bulk-actions.md) and a
  [timeline](content-and-data/crm/activities.md) of logged calls and meetings;
  every section's table selects, acts and exports as a CSV that re-imports, and
  [companies import](content-and-data/crm/companies.md#import) too; and
  automations gain [CRM events and steps](content-and-data/crm/automations.md).
  Links to the older `/contacts` address still open the hub.
- **[Email templates and snippets](content-and-data/crm/email-templates.md)** — the
  one-to-one email from a record picks a **Template** that fills the subject and body,
  inserts a **Snippet** at the caret, and saves the letter you just wrote as either.
  Both take [merge fields](content-and-data/crm/email-templates.md#merge-fields) —
  `{{contact.firstName}}`, `{{deal.name}}`, `{{sender.name}}` — filled at send time
  and previewed as you type, with the fields that have no value counted under the
  message. Shared templates are every editor's; personal ones are yours. Managed
  under [CRM → Settings](content-and-data/crm/settings.md#email-templates) and over
  the [REST API](/api/resources/email-templates).
- **[Saved views in the CRM](content-and-data/crm/views.md)** — every CRM list keeps
  its filters, columns and sort under a name: open a view from the views menu or from
  its link, share it with the team, make it your default for the section. The Contacts
  list gains a filter bar with owner, stage, source, company, tags, dates, purchases and
  one filter per custom field; a saved contacts view can be an
  [email audience](content-and-data/crm/views.md#segments-and-views) beside a
  segment.
- **[Companies, pipelines, deals, tasks and activities over the REST API](/api/resources/companies)** —
  the CRM's records join contacts on `/v1`, under one pair of scopes, `crm:read` and
  `crm:write`. Create a [company](/api/resources/companies) keyed by its domain, open a
  [deal](/api/resources/deals) and move it through its [pipeline](/api/resources/pipelines)
  by stage or by status, assign a [task](/api/resources/tasks) with a due date, and
  [log a call](/api/resources/activities) as it ends. Every list takes `?updatedAfter=`
  for a sync that walks only what changed. A [contact](/api/resources/contacts#crm-profile)
  gains its CRM profile — phone, job title, company, owner, lifecycle stage — written per
  site and readable as one, and `/v1/usage` reports the size of each collection.
- **[Functions that can carry a calculator](building-sites/bindings/overview.md#no-code-functions)** —
  an expression can call `min`, `max`, `round`, `floor`, `ceil`, `abs` and `format`, and
  can read any site variable by its name, so a price lives in one variable and every
  page and calculator follows it. A parameter takes a **label**, a starting value and a
  list of **choices**, and the
  [Function Widget](building-sites/besigner/element-catalog.md) asks each one as what it
  is — a number box, a switch, a list — shows several named results instead of one, and
  can update as the visitor types. For a design of your own, the
  [Calculator elements](building-sites/bindings/overview.md#a-calculator-you-lay-out) bind
  inputs, results and conditional rows to one function anywhere on the canvas.

## August 2026 — the canvas, up close

- **[Style hover, focus and the other states](building-sites/besigner/responsive-styling.md#interaction-states)** —
  a row of chips under the breakpoint chip: **Default**, **Hover**, **Active**,
  **Focus** and **Disabled**. Pick one and the whole styles panel switches to that
  state, with the element **held in it on the canvas** so you can see what you are
  doing. Fields you don't touch keep inheriting, states combine with breakpoints, and
  Focus is `:focus-visible` — [keyboard focus](building-sites/besigner/responsive-styling.md#focus-state),
  so styling it can essentially only add an indicator, never remove one.
- **[Text is edited on the element itself](building-sites/besigner/text-editing.md#edit-inline)** —
  double-click and you are typing into the real heading, at its real size and weight,
  with the page reflowing around you. The selection chrome stands aside while you
  type. **Escape** cancels, **Enter** commits a plain element, and a wrapped line of
  inline text is now outlined
  [line box by line box](building-sites/besigner/text-editing.md#wrapped-outlines)
  instead of by one rectangle covering its neighbors.
- **[Formatted text belongs to the canvas](building-sites/besigner/text-editing.md#the-text-attribute)** —
  once an element carries bold, links or lists, the panel's **Text** field shows it
  read-only and says why, rather than letting a plain edit silently throw the markup
  away. **[Remove formatting](building-sites/besigner/text-editing.md#remove-formatting)**
  keeps every word and line break, drops the formatting, and is one undo step.
- **[One box styler, on your theme's spacing ladder](building-sites/besigner/responsive-styling.md#box-stylers)** —
  margin, border, padding and contents in a single diagram, with the sides named in
  words rather than as `mt` / `ml`, and a value shown on each side once it is set.
  Space is set from [nine named steps](building-sites/besigner/responsive-styling.md#spacing-steps)
  that follow your theme, or an exact amount whose
  [unit is explained where you pick it](building-sites/besigner/responsive-styling.md#spacing-units).
- **[Rooms are per version](building-sites/besigner/live-co-editing.md#per-version-rooms)** —
  co-editing pairs you with the people on **the same version** of a document, matching
  where the live edits actually flow. Two people on different versions no longer see
  an avatar promising a connection that isn't there.
- **[See who's in a document before you open it](building-sites/besigner/live-co-editing.md#presence-in-lists)** —
  avatars on the row in the Screens and Layouts lists and the Components, Templates
  and Site emails cards.
- **[User accounts are a switch per site](guides/member-accounts.md)** — visitor
  sign-in is **off until you turn it on**, so a brochure site does not quietly serve
  `/signin`, `/signup` and `/recover`. Turning it on serves them and puts the Members
  elements in the editor; turning it back off hides the pages and
  [deletes nothing](guides/member-accounts.md).
- **[Report an issue asks the right questions](workspace-and-billing/report-an-issue.md#what-to-write)** —
  the dialog says plainly [what it is and is not for](workspace-and-billing/report-an-issue.md#is-it-us-or-your-site),
  then asks per-kind: what you were doing and whether it happens every time for a bug,
  what you are trying to do that you can't for an idea. A question is checked against
  the documentation first, and often answered without filing anything.
- **[Assist shows its sources](getting-started/aglyn-assist.md#answers-straight-from-the-documentation)** —
  every written answer now lists the documentation sections it drew on, as links you
  can follow.

## August 2026 — knowing what happened

- **[Bandwidth, and what happens past it](workspace-and-billing/billing-and-plans/bandwidth.md)** —
  every plan's monthly traffic allowance is now enforceable. On a paid plan the extra is
  metered and billed and your sites keep serving; on Free the site is **paused until the
  start of next month**, clears itself when the month turns, and comes straight back if
  you upgrade. Nothing is ever deleted.
- **[Run history that says what happened](marketing-and-automation/workflows-and-actions/actions-builder.md#run-history)** —
  the **Runs** dialog is a real log: when it ran, what triggered it, whether it
  succeeded, and what each step did. A run stopped by an unmet condition is recorded as
  **Skipped**, naming the field — the answer to "why didn't my automation fire?".
- **[An Inbox of people, not forms](content-and-data/forms/overview.md#the-inbox)** — a
  submission shows who sent it, how long ago, and **where it went**: chips under the
  fields say whether it also became a dataset record.
- **[Count your recipients before you send](marketing-and-automation/email-campaigns/overview.md#recipient-count)** —
  the campaign composer counts the audience while you are still writing, with
  duplicates, unsubscribes and your monthly cap already taken off.
- **[Popups that cap once per session](marketing-and-automation/marketing-overlays/overview.md#frequency)** —
  show a popup at most once per visit, or hide it for a number of days after it is
  dismissed. Scheduled campaigns now actually send, every fifteen minutes.
- **[Average time on a screen](marketing-and-automation/analytics/overview.md#dwell-time)** —
  beside a screen's views, how long visitors stayed. The **Traffic** card was rebuilt too,
  and its growth figure now follows the range you picked.
- **[Download any asset](content-and-data/media/overview.md#download-file)** — from the
  detail drawer or the card menu, for public and private files alike, and the drawer
  says which CDN variants that file actually has.
- **[The Orders screen you were promised](commerce-and-bookings/commerce/overview.md#orders-screen)** —
  a real table with a Channel column, colored status pills, and revenue, order-count and
  average-order-value tiles against the previous 30 days.
- **[Free listings say Free](developers/plugins/overview.md#whats-included)** — the
  marketplace shows a price on every card, stars where a listing has been rated, and a
  **What's included** box on the listing page.
- **[Make the platform yours](workspace-and-billing/white-label.md)** — white-label now
  reaches transactional email: your logo in the header, your product name and support
  URL in the copy. Self-hosters can rename the product itself and serve every site from
  their own apex.
- **[Report an issue](workspace-and-billing/report-an-issue.md)** — a bug report from any
  console page, on every plan, with the page, workspace and version attached for you.

## August 2026 — editing together

- **[A visual editor for long documents](building-sites/besigner/long-form-markdown.md#the-markdown-element)** —
  the Markdown element's **Content** attribute is a WYSIWYG editor, not a text box:
  headings, bold, links, lists, quotes, images, code and tables from a toolbar, pasting
  from a Google Doc keeps its formatting, and a **Markdown** switch shows the raw source
  when you want it. Editing a whole policy page no longer means preparing one long paste.
- **[Live co-editing](building-sites/besigner/live-co-editing.md)** — open the same
  screen, layout, component, template, or designed email as a teammate and edit it
  **together**: presence avatars in the toolbar, each collaborator's cursor and
  selection on the canvas in their own color, and element-level live changes that
  never disturb your undo history.
- **[Concurrent-save protection](building-sites/besigner/live-co-editing.md#when-a-save-is-refused)** —
  if someone else saves the document you're editing, the besigner pauses saving and
  tells you **the moment it happens**, keeping everything on your canvas until you
  reload. No silent overwrites, in either direction.
- **[Local draft recovery](building-sites/besigner/live-co-editing.md#local-draft-recovery)** —
  the besigner keeps a local draft of unsaved work in your browser; after a crash or an
  accidental close, it offers the work back with **Restore** / **Discard**.
- **[Apex custom domains](building-sites/custom-domains/connect-a-domain.md)** — connect
  the bare `example.com`, not just `www`: an ALIAS/ANAME to `sites.aglyn.app` (or an A
  record, where your registrar has no ALIAS) verifies in the same **Verify & connect**
  click as a CNAME.
- **[Edit from the live site](building-sites/besigner/edit-from-the-live-site.md)** —
  an admin bar on your published site that jumps from any live page straight into the
  besigner for the screen serving it.

## Besigner copy & paste

- **[Copy and paste elements](building-sites/besigner/copy-paste.md)** — copy any element with
  its children and paste it somewhere else, **including into a different screen, layout,
  component or template**. Available from the **⋮** menu on the canvas and in the hierarchy,
  or with <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>V</kbd>. Multi-selections copy
  in document order, and a paste that would bring in an element the target document doesn't
  have is refused with a message instead of landing half-finished.
- <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>A</kbd> now selects every element at the same depth as
  the current selection.

## Scalable audience pricing

- **[Unlimited member accounts on every plan](workspace-and-billing/teams-and-roles/overview.md#site-membership)** —
  visitors who sign up to your published site are never metered, capped, or charged per
  account, on any tier including Free.
- **[Contact audience bands](workspace-and-billing/billing-and-plans/overview.md#crm-records)** —
  your contacts CRM is priced as an included band per tier. On paid plans, growing past
  the band **never drops a record**: extra contacts will bill as small metered overage
  ($0.25–$1.00 per 1,000/month, cheaper on higher tiers). The billing page has a new
  Contacts meter with a live estimate. Overage billing began when the
  [CRM](content-and-data/crm/overview.md) opened to every workspace.
- **Clearer seat language** — what plan cards used to call "members per host" is now
  **site collaborators**: per-site teammate seats. Member accounts were never seats.
- **[Platform fees on the plan cards](workspace-and-billing/billing-and-plans/overview.md#platform-fees)** —
  each tier now shows its declining transaction-fee ladder, including the digital rate
  that applies to paid memberships and gated content.

## Marketplace at the organization level

- **[One Marketplace for the whole organization](developers/plugins/overview.md)** — browse,
  install, manage and publish marketplace items from a single **Marketplace** destination in
  the organization navigation (**Browse**, **Installed**, and **Publish** tabs), instead of a
  per-site Marketplace tab. Old per-site links redirect here.
- **Marketplace is the market; Plugins is the switchboard** — the two live side by side in
  the organization navigation and do different jobs. **Marketplace** is where you browse,
  install and publish. **Plugins** is where you turn things on and off: an **Installed from
  the marketplace** card and a **Built in** card, each row with a switch and its per-plugin
  settings. Look for a plugin's on/off switch under **Plugins**, not under Marketplace.
  The seller area is its own set of marketplace sections — **Publish**, **Publisher
  Profile**, **Listings**, **Payouts** and **Sales**. Old per-site links redirect into the
  matching organization section.
- **Install targeting** — when you install, choose **All sites** (organization-wide, and any
  sites you add later) or **Selected sites**. Site-scoped artifacts (components, templates,
  layouts) install onto every current site and note that new sites aren't added automatically.
- **[Publish from any site](developers/plugins/publishing/publisher-handbook.md#where-to-publish-from)** —
  the **Publish** tab picks a source site, then a component, a layout, or the whole site as a
  template. The per-site Publish shortcuts still work.
- **[Dataset schemas and email templates are publishable](developers/plugins/publishing/publisher-handbook.md#where-to-publish-from)** —
  share the field model of a dataset (structure only — **records never travel**) or a
  transactional email you've designed. A schema installs as a new empty dataset with its
  reference fields relinked by name; an email installs as a **draft version**, so it never
  replaces an email a site is already sending.

## REST API & API keys

- **[The Aglyn REST API](https://docs.aglyn.com/api)** — programmatic access to
  your organization's datasets and records (full CRUD), contacts, sites, and
  form submissions, authenticated with **API keys** you create under
  **Organization → Settings → API keys**. Keys are scoped, shown once, and
  Business-tier; the API supports cursor pagination, per-key rate limits,
  idempotent writes, and a consistent error envelope. See the new
  [API reference](https://docs.aglyn.com/api).
- **[Record a shipment over the API](https://docs.aglyn.com/api/resources/orders#record-a-shipment)** —
  the new **Orders — record shipments** key permission lets a 3PL, a warehouse
  system or a label printer mark an order **fulfilled** or **delivered** and attach
  the carrier and tracking number, so a store can be both sold from and shipped from
  outside the console. It obeys the same order-status rules the console does, and
  sending the same request twice records the parcel once.

## In-console help

- **[Documentation from the console](getting-started/console-tour.md#the-app-bar)** —
  the account menu now has a **Documentation** entry that opens this site in a
  new tab, and feature pages grew a small **?** icon next to their titles: hover
  for a one-line summary, click through for the full docs page.
- **[Help everywhere](getting-started/console-tour.md#in-context-help)** — the
  same **?** affordance now covers cards, form fields, table headers, the
  staff console, and the Besigner's style and attribute panels, each
  deep-linking to the exact docs section it explains.

## Nav menu system

- **[Dropdown Panel preset](building-sites/menus-and-navigation/overview.md#the-dropdown-panel-preset)** —
  a primitive-built hover panel (Stack + Button + hidden panel) that inserts
  with its hover choreography **pre-wired as editable interactions**: show on
  hover with Esc/outside-click dismissal, hide on leave with a 250ms grace
  delay. Show/hide steps themselves gained **Delay** and **Close on
  Esc / outside click** options in the interaction builder.
- **[Menus & navigation](building-sites/menus-and-navigation/overview.md)** — a
  **Dropdown Menu**, a **Mega Menu** with a free-form wide panel, a slide-in
  **Drawer** with a **Menu Button**, and a one-insert **Mobile Nav** preset.
  Every menu click-toggles out of the box; hover opening (and anything
  fancier) is authored as an interaction. Interactions gained hover
  enter/leave triggers, a repeatable *every time* frequency, element
  **show/hide** actions with a canvas element picker, and **menu** and
  **drawer open/close** actions; the styles panel gained a per-device-band
  **Visibility** control.

## Designed content collections

- **[First-class blog pages](building-sites/site-templates/build-a-blog.md)** — collection
  list and entry routes render through your site theme and shared layout. Pick a
  **List template screen** and an **Entry template screen** per collection in
  **Content**, drop the new **Collection Entries** block (repeats title, date,
  excerpt, Read more per published entry — works on any screen via its
  collection-slug attribute), and render markdown with the themed **Entry
  Body** block. With no template set, the built-in pages still compose inside
  your theme and default layout.

## Self-serve add-ons

- **[Add-ons](workspace-and-billing/billing-and-plans/add-ons.md)** — buy manager and
  member seats, extra datasets, extra sites, POS registers, and the Event Calendar
  straight from **Billing → Add-ons**: prorated previews before every change, hard caps
  where your plan tops out, and quantities that re-price automatically on plan switches.
  No more asking support to enable an add-on.

## Designer & email wave

- **[Responsive styling](building-sites/besigner/responsive-styling.md)** — the artboard
  preview mode now scopes style edits per breakpoint (XS–XL), the box
  stylers are fully interactive with side/axis/all fan-out and units, and
  every element takes custom classes plus a CSS builder (builder / raw
  CSS / raw JSS) on its `sx`.
- **[Designed emails](marketing-and-automation/email-campaigns/designed-emails.md)** — build
  campaign emails in the besigner with email-safe blocks and merge
  tokens; campaigns pick templates by id and support test sends.
- **Rename-safe references everywhere** — products, collections,
  categories, datasets, and screens are picked from lists and stored by
  id; the reference-health audit flags anything dangling.
- **Console reorganization** — site users and analytics get their own
  sections, the dashboard gains commerce and campaign glance widgets, and
  the Products/Marketing/Workflows hubs are tabbed with `?tab=` deep
  links. Notifications + [Manage Account](workspace-and-billing/manage-account.md)
  live under a personal Manage area.
- **[Redirects v2](building-sites/redirects/overview.md)** — prefix and regex match
  modes with capture substitution (`$1`), priority ordering, and an
  inline tester.
- **Org & team v2** — organization logo + contact details, a team member
  detail page with role/title editing and per-member activity, personal
  marketplace profiles, and profile images for every user.
- **Staff console v3** — impersonate a user or an org's owner (audited,
  bannered), edit orgs and user identities directly, and paginated,
  card-styled admin lists.

## Ecommerce platform

The biggest wave yet turns every Aglyn site into a full store, competitive
with Shopify and Squarespace:

- **[Product catalog](commerce-and-bookings/commerce/catalog.md)** — variants and options,
  categories, tags, smart collections, Shopify-compatible CSV import.
- **Storefront blocks** — product grids with facets, product pages with
  variant pickers, cart drawer + checkout with wallets, customer accounts,
  wishlists, newsletter capture. All designable in the besigner.
- **Digital goods** — secure downloads with automatic update re-delivery,
  license keys, subscription products, members-only content and video.
- **[POS & reservations](commerce-and-bookings/commerce/pos-and-reservations.md)** — a console
  register (cash, QR card, room folios) and date-range stays with deposits.
- **Growth tools** — discounts engine, gift cards, abandoned-cart recovery,
  verified reviews, related products, back-in-stock alerts, and a commerce
  analytics dashboard.
- **[New pricing](workspace-and-billing/billing-and-plans/overview.md)** — Starter $16, Pro $39,
  Business $99, and the new Advanced $299 (annual), with platform fees that
  drop to 0% as you upgrade. Pricing and the features included in each tier
  are provisional during pre-release and may change at any time.

## Latest polish wave

The newest round tightened every marketing, billing, and operations loop:

- **[Overlays](marketing-and-automation/marketing-overlays/overview.md)** now track per-overlay views, clicks,
  and dismissals — mirrored into your GA property as `aglyn_overlay` events.
- **[Campaigns](marketing-and-automation/email-campaigns/overview.md)** gained `{{firstName|there}}`-style merge
  tags and **scheduled sends** with cancelation.
- **[Experiments](marketing-and-automation/email-campaigns/overview.md#experiments)** can end on a date or
  **auto-declare a winner** at your chosen confidence level, and exposures/conversions
  mirror into GA as `aglyn_experiment` events.
- **[Automations](marketing-and-automation/workflows-and-actions/actions-builder.md)** picked up frequency
  controls: once per session, once per visitor, or a cooldown window.
- **[Workflows](marketing-and-automation/workflows-and-actions/build-a-workflow.md)** log every run with outcome
  and duration; the Logic page's **Reference health** card flags automations pointing at
  deleted workflows, datasets, or functions.
- **[Dataset imports](content-and-data/datasets/import-export.md)** can **upsert on a key field** instead
  of appending duplicates.
- **[Billing](workspace-and-billing/billing-and-plans/overview.md)** added the Stripe **Billing Portal** for
  payment methods, a past-due banner during retry windows, and usage-threshold
  notifications to org admins.
- The **Marketing hub** opens with an at-a-glance rollup of live overlays, email
  engagement, and experiment states; commerce orders now notify site managers in-app.

## Build & design

- **[The Besigner](building-sites/besigner/overview.md)** — multi-select across hierarchy and canvas,
  whole-selection multi-drag, reliable reparenting with placement markers, inline and basic
  rich-text editing, and clearer "why this drop was rejected" messaging.
- **[Screens & layouts](building-sites/screens-and-layouts/overview.md)** — hierarchical routing with
  cascading slug rewrites, shared **layouts** with slots, reusable components, and **named
  versions with scheduled publishing**.
- **[Theme builder](building-sites/theme-builder/overview.md)** — site theme editor with live preview and
  light/dark schemes, supplied to the canvas so previews match the live site.
- **[Templates, blocks & content](building-sites/site-templates/overview.md)** — starter template gallery,
  save-site-as-template, a section & block library, and a blog with collections and RSS.

## Data

- **[Datasets & dynamic content](content-and-data/datasets/overview.md)** — typed model builder, typed
  document editor, **relations** (including many-to-many), a query layer, repeatable
  components, and CSV/JSON round-tripping.
- **[Bindings, variables & functions](building-sites/bindings/overview.md)** — **rename-safe id tokens**,
  a picker-first insert experience, a no-code function builder, and a where-used safety scan.
- **[Site search](building-sites/site-search/overview.md)** — search across pages and dataset records.

## Media

- **[Media library & CDN](content-and-data/media/overview.md)** — folders as grid cards with
  drag-and-drop organizing, one shared picker everywhere, metadata (including your own
  custom key/value pairs) and bulk edit, image transforms, replace-in-place, an on-demand
  **Used on** audit, large video uploads, and **CDN delivery** with WebP variants (paid).
  Media URLs are **stable**: replacing a file or moving it between folders never breaks an
  existing embed or a link you already copied.

## Grow

- **[Forms & lead capture](content-and-data/forms/overview.md)** — form components, an inbox reader, and
  dataset-backed submissions.
- **[CRM](content-and-data/crm/overview.md)** — unified ingestion from forms,
  members, orders, and bookings, with tags, notes, CSV export, **segments** and a
  [REST API](/api/resources/contacts).
- **[Email campaigns](marketing-and-automation/email-campaigns/overview.md)** — audiences, tiered send caps, and
  unsubscribe handling.
- **[Marketing overlays](marketing-and-automation/marketing-overlays/overview.md)** — a site-wide announcement bar and
  **promotional popups v2** with triggers, capping, scheduling, email capture, and metrics.

## Sell

- **[Commerce](commerce-and-bookings/commerce/overview.md)** — starter selling plus commerce v2 (receipts,
  inventory, coupon codes) and an orders page with filters and CSV export.
- **[Bookings & scheduling](commerce-and-bookings/bookings/overview.md)** — services, availability, a booking
  widget, Stripe payments with slot holds, and reminder emails.

## Reach & measure

- **[SEO toolkit](building-sites/seo/overview.md)** — per-screen SEO, sitemap/robots, JSON-LD, and Open
  Graph/Twitter cards.
- **[Analytics](marketing-and-automation/analytics/overview.md)** — pageview beacon, insights (referrers, devices,
  ranges), and **per-screen traffic** (Pro+).
- **[Multilingual](building-sites/multilingual/overview.md)** — locale variants, hreflang, and a language
  switcher (v1).

## Extend & automate

- **[Plugins & marketplace](developers/plugins/overview.md)** — a plugin registry with install/upgrade,
  a sandboxed runtime, per-plugin config, a network bridge, and marketplace monetization.
- **[Workflows, actions & webhooks](marketing-and-automation/workflows-and-actions/overview.md)** — event-to-action
  automation, workflows on site events, and outbound/inbound webhooks.
- **[AI assist](ai/overview.md)** — copy assist for any text prop and AI Generate
  Section.

## Operate

- **[Teams, roles & membership](workspace-and-billing/teams-and-roles/overview.md)** — custom roles with per-member
  overrides, and members-only site areas.
- **[Billing & plans](workspace-and-billing/billing-and-plans/overview.md)** — aligned tiers, entitlement gates,
  usage meters for every quota, and seat add-ons.
- **[Custom domains](building-sites/custom-domains/overview.md)** and **[redirects](building-sites/redirects/overview.md)** —
  self-service domain setup with DNS verification, and a redirect manager with loop checks
  and hit metrics.
- **[Site protection & error pages](building-sites/site-protection/overview.md)** — per-screen passwords,
  custom 404/401/403/503 screens, and maintenance mode.
- **[Staff console](staff-console/overview.md)** *(Aglyn staff only)* — tenant management,
  entitlement editor, users admin, suspension, and an audit viewer.
- **[Feature flags](staff-console/feature-flags.md)** *(Aglyn staff only)* — Remote
  Config–backed release gating with percentage rollout; staff preview unreleased
  features with warnings.
- **[Organization workspaces](workspace-and-billing/teams-and-roles/overview.md#organizations)** — orgs own
  multiple sites with shared billing, role-based membership with per-site access, and
  Slack-style workspace subdomains
  ([architecture](staff-console/architecture-multi-tenancy.md)).
