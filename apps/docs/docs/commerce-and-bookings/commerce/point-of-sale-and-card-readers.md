---
sidebar_position: 3.4
title: "Set up Aglyn POS and card readers"
sidebar_label: "Set up POS and card readers"
description: "Set up your Aglyn point of sale: know your register, order and pair card readers, and make your first in-person sale. Step by step, with a printable PDF."
keywords:
  - "point of sale setup"
  - "card reader setup"
  - "POS system small business"
  - "pair card reader"
  - "Aglyn POS"
image: /img/guides/og/point-of-sale-and-card-readers.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="point-of-sale" steps={[{"name": "Order your card readers", "anchor": "step-2"}, {"name": "Pair them when they arrive", "anchor": "step-3"}, {"name": "Ring it up", "anchor": "step-4"}]} />

Ring up jobs at the counter on the same products and customers as your website. This guide covers your register, ordering card readers from Aglyn, pairing them, and your first sale.

<PdfGuideDownload guide="point-of-sale" />

## At a glance

1. Know your register
2. Order your card readers
3. Pair them when they arrive
4. Ring up your first sale

## Step 1: Know your register {#step-1}

The point of sale comes with Pro and above, and **Pro includes one register**. One register covers every way you take payment in person:

- **An iPad or laptop at the counter**, running the register in its browser.
- **The touchscreen reader (S700)**, where your customer taps or inserts their card.
- **A phone with the Aglyn POS app and the pocket reader (M2)**, for taking a card away from the counter.

A second register, $89 a month, is only for when another station needs its own shifts, cash counts and day totals. Most businesses never need one.

**Quick keys:** turn on **Quick key at the register** in a product’s editor to put it one tap away.

**To open it:** sign in at `app.aglyn.com`, open your site and click **POS** in the tabs along the top. Or sign in to the Aglyn POS app on your phone or tablet.

**The first time:** the page asks you to add your register. Click **Add a register**, type a name such as **Front counter** in **New register**, click **Add**, and go back to **POS**.

:::tip[Card payments need payments set up first]

Cash works from day one. Card payments, at the counter or online, start working once your payments and sales tax are set up: see [Set up payments with Stripe](/commerce-and-bookings/commerce/turn-on-payments-and-sales-tax).

:::

<p className="guide-part">Card readers</p>

## Order and pair your readers

### Step 2: Order your card readers {#step-2}

Open **Products › Point of sale** (under **Settings** in the menu on the left) and find the **Hardware** card.

| Reader | What it is for | Price |
| --- | --- | --- |
| Pocket reader (M2) | Pairs with the Aglyn POS app on your phone or tablet by Bluetooth. Small enough to take anywhere. | $77 |
| Touchscreen reader (S700) | Your customer sees the total on its screen and taps or inserts their card. Runs on Wi-Fi. | $389 |

1. Choose a **Quantity** for each reader you want.
2. Choose **Shipping**: **Standard shipping** ($30) or **Express shipping** ($70), once per order.
3. Tick **I accept the hardware terms of sale** and **I am buying this hardware for use in my business**.
4. Click **Check out** at the top of the card, enter your shipping address, a phone number for the carrier and your card, and pay.

Prices are before tax. **We check and set up each reader before it ships**. **Your orders** on the same card follows each order from **Order received** to **Being prepared**, **Shipped** and **Delivered**, and we email you as it ships.

### Step 3: Pair them when they arrive {#step-3}

**Touchscreen reader (S700).** We registered it to your store before it shipped. Charge it, switch it on and connect it to your Wi-Fi from the reader’s **Settings**. It appears on the **POS devices** card on the same page, reading **Online**. Leave it plugged in and on, so it gets its updates.

**Pocket reader (M2).** Charge it and switch it on. In the Aglyn POS app, open **Card readers**, tap **Find Bluetooth readers**, then **Connect** beside your reader. Allow Bluetooth and location when the app asks: card networks require the location of in-person payments.

<p className="guide-part">At the counter</p>

## Your first sale

### Step 4: Ring it up {#step-4}

1. Tap a product on **★ Quick keys**, pick a category, or type in the search box. A product with options asks for them first.
2. Tap **Charge**. The tax is added and the balance due shows.
3. Choose how they pay:
   - **Cash**: enter what they handed you, or tap **Exact**. The register shows the change. Tap **Take cash**.
   - **Card reader**: sends the amount to your reader, and the customer taps, inserts or swipes there.
   - **Card (QR)**: shows a code the customer scans to pay on their own phone.

4. Splitting the bill? Type a smaller amount before you pick how they pay; the rest stays open for the next payment.
5. Offer a receipt: **Email receipt to**, or **Print receipt**. Then tap **New sale**.

Every sale lands in **Products › Orders** beside your online orders, tagged with its register.

#### Shifts and the cash drawer

**Open a shift** with your starting cash from the strip above the basket. At the end of the day, **Close shift**, count the drawer and enter what’s in it. The **Z report** keeps the day’s figures.

#### Your whole team

Everyone rings up on their own login, so every sale records who rang it. Wrong item? **Void sale** cancels the whole sale and refunds any card payment.

:::note[Stuck on a step?]

**Something not working at the counter?** Email us and we’ll help. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="point-of-sale" />

## Related

- [POS hardware](/commerce-and-bookings/commerce/pos-hardware)
- [POS and reservations](/commerce-and-bookings/commerce/pos-and-reservations)
- [Running the register](/commerce-and-bookings/commerce/pos-operations)
- [All setup guides, with PDF downloads](/guides/setup-guides)
