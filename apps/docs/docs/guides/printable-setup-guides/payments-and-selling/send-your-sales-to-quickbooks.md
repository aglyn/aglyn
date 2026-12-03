---
slug: /guides/printable-setup-guides/send-your-sales-to-quickbooks
sidebar_position: 4
title: "Connect Aglyn to QuickBooks Online"
sidebar_label: "QuickBooks Online"
description: "Send every Aglyn sale, refund, fee and payout to QuickBooks Online, posted to the accounts you choose, with nothing to type in. Step by step, plus a PDF."
keywords:
  - "QuickBooks Online integration"
  - "sync sales to QuickBooks"
  - "QuickBooks ecommerce sync"
  - "post Stripe payouts to QuickBooks"
  - "Aglyn QuickBooks"
image: /img/guides/og/send-your-sales-to-quickbooks.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="quickbooks" steps={[{"name": "Choose your accounts", "anchor": "step-2"}, {"name": "See what lands in QuickBooks", "anchor": "step-3"}]} />

QuickBooks stays your accounting. Once it’s connected, Aglyn posts your store’s money to it as it happens: every sale, every refund, every Aglyn fee and every payout to your bank. Nothing to type in.

<PdfGuideDownload guide="quickbooks" />

### What it does

- Posts sales from your website, your quotes and your register
- Posts refunds, Aglyn’s fees and your payouts
- Uses the accounts you choose; it never adds accounts to your chart

### What it doesn’t

- Take payments: your customers pay through Aglyn
- Touch your other expenses, like supplies and rent: they stay in QuickBooks as they do now
- Work with QuickBooks Desktop: it’s for **QuickBooks Online**

## Before you start

You need a QuickBooks Online login that can approve app connections, and these accounts in your chart of accounts. Your accountant can set them up if they aren’t there yet:

- An **income** account for your sales (and one for shipping income, if you want it separate).
- A **bank** account that stands for the money waiting in your payments account before each payout. Name it something like **Payments clearing**.
- An **expense** account for fees: Aglyn’s fee on each sale and the fees Stripe takes.
- The **bank** account your payouts land in.
- If you charge sales tax, at your own rates or calculated automatically at checkout: sales tax set up in QuickBooks, under **Taxes**. Until it is, sales with tax wait in Aglyn rather than post without it.
- If you take cash at the register or sell gift cards: a **bank** account for cash and other payments, and a **liability** account for gift cards.

## Step 1: Connect QuickBooks Online {#step-1}

1. Sign in at `app.aglyn.com`. In the site picker at the top left, choose **All sites** to see your workspace’s tabs.
2. Click **Accounting**, then **Connection** on the left.
3. On the **Connect your books** card, click **Connect QuickBooks Online**. Sign in to QuickBooks, pick your company and approve the connection.

You come back to Aglyn, which shows your company’s name.

<p className="guide-part">Accounting</p>

## Choose your accounts, then let it run

### Step 2: Choose your accounts {#step-2}

Under **Accounts and tax**, pick an account from your chart for each line:

| Setting | Pick |
| --- | --- |
| Sales income | Your income account for sales. |
| Shipping income | Optional. Leave it empty to record shipping with your sales. |
| Stripe clearing account | The clearing bank account you set up: sales go into it, payouts come out of it. |
| Aglyn fee expense | Your expense account for fees. It takes Aglyn’s fee on each sale and the fees Stripe takes. |
| Payout bank account | The bank account your payouts land in. |
| Tips | Optional. Where tips taken at the register go. Leave it empty to record them with your sales. |
| Cash and other payments | A bank account for money that doesn’t come through your card payments: cash at the register, room charges and marketplace sales. Needed once you take one of those. |
| Gift card liability | Where gift cards you sell are owed until they’re spent. Needed once you sell a gift card or take one as payment. |
| Sales tax codes | Your QuickBooks tax code for orders with sales tax, and for orders without. |

Choose **One sales receipt per order**, or **One summary journal entry per day**, which also asks for a **Sales tax liability** account. Set a **Start date**: a date before today brings in your earlier sales too. Click **Save**. Nothing posts until the accounts are chosen.

The first save adds two items to your QuickBooks products and services, **Aglyn sales** and **Aglyn shipping**, which your sales receipts use. Choosing a tips or gift card account adds **Aglyn tips** or **Aglyn gift cards** the same way.

## Once it’s running

### Step 3: See what lands in QuickBooks {#step-3}

| In Aglyn | In QuickBooks Online |
| --- | --- |
| A paid order | A **sales receipt**, one line per item plus shipping, discount and sales tax |
| A refund | A **refund receipt** |
| The Aglyn fee on a sale | An **expense** to your fee account |
| Stripe’s fees on a payout | An **expense** to your fee account, posted with each payout |
| A payout to your bank | A **transfer** from the clearing account to your bank account |

Every sale goes into the clearing account first, so receipts read the same however they were paid. Then:

| On the sale | In QuickBooks Online |
| --- | --- |
| Paid by card | Stays in the clearing account until your payout. The fees Stripe took post with that payout. |
| Paid in cash, by room charge or on a marketplace | A **transfer** moves it from the clearing account to your cash and other payments account. Marketplace sales post without sales tax: the marketplace collects and remits it. |
| A gift card sold | A line on your gift card liability, without tax. It isn’t a sale yet. |
| A gift card spent | A line that takes it off your gift card liability. |
| Store credit used | A discount on the sale. |
| A tip | Its own line, without tax, to your tips account. |

:::tip[If something doesn’t post]

**Accounting › Sync activity** lists everything posted and waiting. **Needs attention** shows anything QuickBooks refused, with its reason, such as an account made inactive, a closed period, or sales tax that isn’t set up yet. Fix it in QuickBooks, then click **Retry** on the item, or **Retry all**. Nothing posts twice.

:::

:::note[Stuck on a step?]

**Questions?** Email **[support@aglyn.com](mailto:support@aglyn.com)**. On Site Care, we’ll set it up with you; it helps to have your accountant there. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="quickbooks" />

## Related

- [Connect QuickBooks Online (full reference)](../../../commerce-and-bookings/commerce/connect-quickbooks-online.md)
- [Connect Xero](../../../commerce-and-bookings/commerce/connect-xero.md)
- [Other accounting software](../../../commerce-and-bookings/commerce/connect-other-accounting-software.md)
- [All printable setup guides](/guides/printable-setup-guides)
