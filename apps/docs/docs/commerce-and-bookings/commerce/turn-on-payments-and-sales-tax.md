---
sidebar_position: 1.5
title: "Set up payments with Stripe in Aglyn"
sidebar_label: "Set up payments with Stripe"
description: "Take card payments in Aglyn with a new or existing Stripe login: set up payments, check Charges enabled, choose sales tax, test an order. Printable PDF."
keywords:
  - "set up Stripe payments"
  - "existing Stripe account"
  - "accept card payments website"
  - "sales tax setup"
  - "Aglyn payments"
image: /img/guides/og/turn-on-payments-and-sales-tax.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="payments-and-sales-tax" steps={[{"name": "Open Payments", "anchor": "step-1"}, {"name": "Set up payments on Stripe’s form", "anchor": "step-2"}, {"name": "Check it reads Charges enabled", "anchor": "step-3"}, {"name": "Choose how you charge sales tax", "anchor": "step-4"}, {"name": "Place a test order, then refund it", "anchor": "step-5"}]} />

Take card payments on your site, on quotes and at your counter. Your store gets its own Stripe account, and your sales are paid into your bank. It works whether you’re new to Stripe or already have a Stripe login. About 15 minutes.

<PdfGuideDownload guide="payments-and-sales-tax" />

## At a glance

1. Open Products, then Payments
2. Set up payments on Stripe’s form
3. Check it reads Charges enabled
4. Choose how you charge sales tax
5. Place a test order, then refund it

## What you’ll need

- **A paid Aglyn plan.** Selling needs one. Choose it on **Billing** first.
- **To be the workspace owner.** Only the owner can set up payments.
- **Your business details**, as the business is registered, and **your own details**, to confirm your identity.
- **The bank account** your sales should be paid into.
- **Your Stripe login**, if you already have one.

### What Stripe is

Stripe is the payments company that takes your customers’ card payments and pays them into your bank. Your customers pay **your** Stripe account, and you have Stripe’s own Dashboard to see payments, refunds, disputes and payouts.

### Before you start

Check your business name, email, phone and website on **Setup › Business**. Aglyn fills them in on Stripe’s form for you, so it’s quicker to fix them there than to retype them.

<p className="guide-part">Set up payments</p>

## Set up your Stripe account

### Step 1: Open Payments {#step-1}

1. Sign in at `app.aglyn.com` and open your site.
2. Click **Products** in the tabs along the top.
3. In the menu on the left, under **Settings**, click **Payments**.

The **Stripe account** line on the **Payments** card reads **Not set up**.

### Step 2: Set up payments on Stripe’s form {#step-2}

Click **Set up payments**. Stripe’s secure form opens, with your business details already filled in. Then follow the path that fits you:

### New to Stripe

1. Enter your email and create your Stripe login.
2. Confirm your business details.
3. Confirm your identity.
4. Add the bank account your sales should be paid into.

When you finish, Stripe brings you back to Aglyn.

### Already have a Stripe login

1. Sign in on Stripe’s form with the login you already use.
2. Stripe offers to reuse the business details and payout bank account from your existing account. Choose your business and confirm, so you don’t type them again.
3. Finish anything Stripe still asks for.

This makes a **new** Stripe account for your Aglyn store, under the same login. Your existing account stays exactly as it is. Stripe offers the reuse only for an account your login is an administrator of.

Can’t finish in one go? Click **Set up payments** again later, and you pick up where you left off.

### Step 3: Check it reads Charges enabled {#step-3}

Back on the **Payments** card, the **Stripe account** line reads **Charges enabled**. If it doesn’t yet, click **Refresh status**.

| If it reads | What to do |
| --- | --- |
| Pending | Stripe is checking your details. That usually takes a minute or two. Check again shortly. |
| Not set up | Stripe still needs something. The card says what, with a **Continue setup** button to finish it. |
| Charges enabled | You’re set. Next, choose your sales tax. |

<p className="guide-part">Sales tax and your first order</p>

## Choose your sales tax, then test an order

### Step 4: Choose how you charge sales tax {#step-4}

Click **Taxes**, in the same menu on the left. **Until you choose and save, customers can’t check out**, so no order is taken without the right tax. Pick one under **Calculation**.

| Choice | What it does |
| --- | --- |
| Manual rates · recommended | You enter the rate you charge, and Aglyn adds it to quotes, online orders and register sales. It suits a business selling from one location. |
| Stripe Tax (automatic) | Stripe works out the tax for each buyer’s address. It needs setup in your Stripe Dashboard first, and Stripe bills you for it. The card shows what Stripe still needs, and checkout stays off until it’s on. |
| Don’t collect sales tax | No tax is added to any order. Only if you have no obligation to collect it. |

**For manual rates:**

1. Enter **Origin country US** and **Origin state**, your state’s two-letter code (such as **TX**): where your business sells from.
2. Click **Add rate**: **Country US**, **State** (the same two letters), your rate in **%**, and a **Label** your customers see, such as **Sales tax**.
3. Leave **Prices include tax** off, so tax is added on top of your prices.
4. Click **Save tax settings**.

The rate you charge is your call; your accountant can confirm it.

### Step 5: Place a test order, then refund it {#step-5}

Buy something small from your own site with your own card, as a customer would. Check that the order shows in **Products › Orders** with the right tax and shipping, and that the order email reaches you. Then refund it from the order.

:::tip[Fees and payouts]

Stripe charges its card processing to your Stripe account, at Stripe’s standard rates. Aglyn’s own fee per sale depends on your plan: the **Payments** card shows yours, and `aglyn.com/pricing` lists every plan’s. Both come out of each payment, and Stripe pays the rest into your bank on your payout schedule, so your bank shows payouts rather than one deposit per sale. Cash never goes through Stripe. To see your payouts, click **View payouts in Stripe** on the **Payments** card. If a payout ever can’t reach your bank, the card says so, and the money waits in your Stripe account until it’s fixed.

:::

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="payments-and-sales-tax" />

## Related

- [Commerce overview](/commerce-and-bookings/commerce/overview)
- [Tax services](/commerce-and-bookings/commerce/tax-services)
- [Currencies](/commerce-and-bookings/commerce/currencies)
- [All setup guides, with PDF downloads](/guides/setup-guides)
