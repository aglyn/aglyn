---
slug: /guides/printable-setup-guides/turn-on-payments-and-sales-tax
sidebar_position: 1
title: "Set up payments and sales tax in Aglyn"
sidebar_label: "Payments and sales tax"
description: "Turn on card payments for your Aglyn store: connect your payout bank account, check charges are enabled, set sales tax. About 15 minutes. Printable PDF."
keywords:
  - "set up online payments"
  - "accept card payments website"
  - "sales tax setup"
  - "Stripe payouts bank account"
  - "Aglyn payments"
image: /img/guides/og/turn-on-payments-and-sales-tax.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="payments-and-sales-tax" steps={[{"name": "Check it reads Charges enabled", "anchor": "step-3"}, {"name": "Choose how you handle sales tax", "anchor": "step-4"}]} />

Before customers can pay a quote online or pay by card at your counter, Aglyn needs two things: the bank account your money goes to, and how you handle sales tax. About 15 minutes. Only the workspace owner can connect the bank account, so this one is yours.

<PdfGuideDownload guide="payments-and-sales-tax" />

## At a glance

1. Open Products, then Payments
2. Set up payments and connect your bank
3. Check it reads Charges enabled
4. Choose how you handle sales tax

## What you’ll need

- **Your business details**, as the business is registered.
- **Your own details**, to confirm your identity.
- **The bank account** you want your payouts in.

## Step 1: Open Payments {#step-1}

1. Sign in at `app.aglyn.com` and open your site.
2. Click **Products** in the tabs along the top.
3. In the menu on the left, under **Settings**, click **Payments**.

The **Payments** card shows **Not set up** until you finish step 2.

## Step 2: Set up payments {#step-2}

Click **Set up payments**. Aglyn opens **the secure setup page, run by Stripe**, the payments company that moves your customers’ card payments to your bank. Fill in your business details, confirm your identity and add the bank account for your payouts. When you finish, it brings you back to Aglyn.

Can’t finish in one go? Click **Set up payments** again later and you pick up where you left off.

<p className="guide-part">Payments and tax</p>

## Finish up, then choose your sales tax

### Step 3: Check it reads Charges enabled {#step-3}

Back on the **Payments** card, the status reads **Charges enabled**. If it doesn’t yet, click **Refresh status**. Customers can now pay you by card: quotes online, and card payments at the register.

### Step 4: Choose how you handle sales tax {#step-4}

Click **Taxes** in the same menu on the left. Until you choose and save, your customers can’t pay online, so no order is taken without the right tax. Pick one under **Calculation**. **For most businesses selling from one location, we recommend Manual rates.**

| Choice | What it does |
| --- | --- |
| Manual rates (below) · recommended | You enter the rate you charge. Aglyn adds it to quotes, online orders and register sales. |
| Stripe Tax (automatic) | The tax is worked out for each customer’s location when they pay. It needs extra setup, so it suits businesses selling into many states. |
| Don’t collect sales tax | No tax is added to any order. Only if you have no obligation to collect it. |

**For manual rates:**

1. Enter **Origin country US** and **Origin state**, your state’s two-letter code (such as **TX**): where your business sells from.
2. Click **Add rate** and fill in **Country US**, **State** (the same two letters), your rate in **%**, and a **Label** your customers see, such as **Sales tax**.
3. Leave **Prices include tax (VAT-style)** off, so tax is added on top of your prices.

Click **Save tax settings**. The rate you charge is your call; your accountant can confirm it.

:::tip[What payouts look like]

Each card payment, online or at the counter, goes into your payments account. Aglyn’s fee and card processing, 2.9% + 30¢ per card payment, online or at the counter, come out first, and the rest is paid out to the bank you connected, so your bank shows payouts rather than one deposit per customer. Cash never goes through it: it stays in your drawer. To see your payouts, click **Refresh status** on the **Payments** card, then **View payouts in Stripe**. If a payout ever can’t reach your bank, the card says so and how much, and the money waits in your payments account until it’s fixed.

:::

:::note[Stuck on a step?]

**Rather do this together?** Email us and we’ll go through it with you. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="payments-and-sales-tax" />

## Related

- [Commerce overview](../../../commerce-and-bookings/commerce/overview.md)
- [Tax services](../../../commerce-and-bookings/commerce/tax-services.md)
- [Currencies](../../../commerce-and-bookings/commerce/currencies.md)
- [All printable setup guides](/guides/printable-setup-guides)
