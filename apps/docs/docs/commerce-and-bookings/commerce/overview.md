---
sidebar_position: 1
title: Commerce
description: Sell physical, digital, and service products with a full catalog, orders pipeline, shipping, taxes, and your own Stripe account.
---

import { PdfGuideCard } from '@site/src/components/PdfGuides';

# Commerce

Aglyn commerce sells from **your own Stripe account**: buyers pay you
directly, you are the seller of record, and Aglyn takes a per-sale platform fee
set by your plan (see
[Platform fees](../../workspace-and-billing/billing-and-plans/overview.md#platform-fees) — the fee
is lower on Pro than on Starter, and Custom carries none). Stripe bills its card
processing to your Stripe account; see [Who charges what](#who-charges-what).

```mermaid
sequenceDiagram
  participant V as Visitor
  participant S as Your site
  participant St as Stripe (your account)
  V->>S: Add product to cart
  V->>S: Checkout
  S->>St: Collect payment (+ platform fee)
  St-->>S: Payment confirmed
  S-->>V: Receipt
  S->>S: Create order, adjust inventory, route suppliers
```

:::info Plan availability
**Paid**. Starter sells up to 100 products (1% physical / 3% digital and service fee).
Pro has no product limit and a lower fee: no fee on physical goods and 1% on digital
and service products. Custom carries no platform fee.
:::

## Who charges what {#who-charges-what}

You set up payments from **Products → Payments → Set up payments**, through
Stripe's onboarding. The Stripe account it creates is yours: it has its own
Stripe login and the full Stripe Dashboard. Every sale your sites take is
charged on it, online and in person: checkout, the cart, subscriptions and
memberships, quotes, invoices, reservations, bookings, the register and Tap to
Pay.

- **Aglyn's platform fee** is your plan's rate and nothing else. It is taken
  from each sale automatically as a Stripe application fee. Cash, gift card
  and store credit payments at the register carry none, and a room charge's
  fee is billed on your monthly invoice.
- **Card processing** is billed by Stripe straight to your Stripe account, at
  Stripe's standard pricing for your account. So is Stripe Tax, if you use it.
  Neither is an Aglyn charge.
- **Refunds** come out of your Stripe balance. Aglyn returns its fee on the
  refunded share.
- **Disputes** are answered in your own Stripe Dashboard, and Stripe bills its
  dispute fee to your account. See [If a dispute is lost](#a-lost-dispute).
- **Payouts** go from Stripe to your bank, on the schedule set in your Stripe
  account.
- **Payment methods** come from your Stripe account's settings. See
  [Payment methods](#payment-methods).

:::note Set up payments before this change?
A store that set up payments earlier keeps the platform-managed (Stripe Express)
account it was given, and everything works exactly as before for it: sales are
charged through Aglyn's Stripe account and paid on to yours, card processing is
passed through at cost inside the platform fee (see
[Platform fees](../../workspace-and-billing/billing-and-plans/overview.md#platform-fees)),
and **View payouts in Stripe** opens the Express dashboard. The kind of account
can't be changed once it is created.
:::

Moving a store from Shopify, Wix or Squarespace? See
[Switching to Aglyn](../../guides/switching-to-aglyn/before-you-switch.md).

![The products hub](/img/commerce/products-page.png)

<PdfGuideCard guide="payments-and-sales-tax" />

## Products hub

The **Products** page is the catalog manager:

- **Products** with up to 3 options and 100 variants each — per-variant SKU,
  barcode, price, compare-at (sale badge), weight, and stock — and
  [add-ons](catalog.md#add-ons) priced on the product's page. See
  [Product catalog](catalog.md).
- **Categories & collections** — a category tree plus manual and smart
  (rule-based) collections with a live match preview.
- **Import and export**: a Shopify product export uploads as it is, a product
  a file matches by handle or SKU is updated, and every step shows its
  choices and a dry run first. Gift cards move over by issuing each card.
  Products, categories, orders, discounts, coupons and gift cards export with
  the fields you pick. See
  [Import and export store data](store-import-and-export.md).
- **Payments** — your Stripe account's setup status and your plan's fee
  ladder.

The store's settings sit under **Settings** at the foot of the Products rail,
a page each:

- **Payments** — your Stripe account and the payment methods shoppers may use.
- **Checkout** — the **Store settings** card (templates, currency, guest
  checkout, terms, receipt footer) and online returns.
- **Taxes** — your tax rates, and a tax service where one is set up.
- **Shipping & delivery** — shipping rates, inventory locations and pickup,
  local delivery, dropship suppliers, and shipping and fulfillment services.
- **Notifications** — which emails customers get, and order webhooks.
- **Point of sale** — registers, staff PINs, register hardware and POS devices.
- **Sales channels** and **Integrations** — the shopping channels,
  marketplaces and other services you connect. Each appears only once there is
  something on it for your store.

An old link to the single Settings page opens **Payments**.

The product list filters through its own toolbar, and every filter and the
search reach the whole catalog, not only the rows on screen. The list is in name
order and pages through whatever matches.

- **Search** matches the start of a word in a product's name, using the first
  word you type.
- **Filters** offers **Product** (the name contains a word, is, or starts
  with), **Status** (Active, Draft, Archived), **Type** (Physical, Digital,
  Service), **Slug**, **SKU** and **Barcode**. A SKU or barcode is matched
  whole, the way you copy or scan it; **is any of** takes several, separated by
  commas.

Filters combine. The one exception: the search, a **Product contains** filter,
and a **SKU** or **Barcode** filter each look a word or code up in a list, and
only one of those lookups can apply at a time. The list says which one it set
aside, above the table, rather than applying it to some products and not
others. Each filter in force shows as a chip above the table; remove the chip to
clear it. See
[Filter and search a list](../../getting-started/console-tour.md#filter-and-search).

**Export** writes every product the filters and search match, in the same order
— up to 10,000 in one file. With nothing filtered, that is the whole catalog
except deleted products.

## Inventory

- Per-variant stock; blank = untracked, 0 = sold out.
- **Oversell policy** per product: stop selling or allow backorders.
- **Low-stock alerts** notify managers once per threshold crossing.
- **Adjustment history** with reason codes (sale, restock, correction…).
- **Locations** split stock across warehouses/storefronts (plan-capped);
  adjustments and POS sales bucket per location.
- **Reserved in checkout** holds units for a shopper who has reached the
  payment page, so the last one cannot be sold twice.

### Inventory locations {#inventory-locations}

The **Inventory locations** card, on **Products → Shipping & delivery**, splits your stock
across warehouses or storefronts: add a location for each place you keep stock,
then set each variant's count per location.

Without locations, every variant has a single stock count. How many locations
you can add depends on your plan; the card says when you reach the limit.

1. Type a name under **New location** and select **Add**. The first location
   you add becomes the **Default**; **Make default** in another row's ⋮ menu
   moves it.
2. Click a location's row, or choose **Add address** in its ⋮ menu, to give
   the location its postal address.
   Shipping labels use it as the address parcels ship from (see
   [Where parcels ship from](./shipping.md#where-parcels-ship-from)), and
   buyers who pick up are sent there.
3. Optionally choose **Pickup** in a row's ⋮ menu to let buyers collect orders there,
   with pickup hours and arrival instructions — see
   [Set up pickup](./pickup-and-local-delivery.md#set-up-pickup).
4. In the products hub, enter each variant's stock for each location.

POS registers sell from the location you give them, so a sale at the till takes
stock from that location. **Remove**, in the row's ⋮ menu, deletes a location
after you confirm.

### Reserved stock {#reserved-stock}

When a shopper reaches the payment page, the units in their basket are
**reserved** — the next shopper is offered what is left, not the same unit. It
is what stops two people paying for the last one.

Your stock count does **not** move when a unit is reserved. A reservation is a
promise, not a sale, and the count means what is on the shelf. The products
list names the difference instead: `3 (1 reserved)` is three units on the shelf
with one of them spoken for, so two are available to buy right now.

A reservation is released when the shopper pays (the count moves then), when
they abandon the checkout, or **after 31 minutes**, whichever comes first. A
checkout page left open expires on its own, so nothing stays reserved by
someone who walked away.

Two cases reserve nothing, deliberately: a variant with no stock tracking has
no number to reserve against, and a product set to **allow backorders** is one
you have told us to keep selling past zero.

Sales at the register are not affected — the till never refuses a sale, because
the shelf in front of the cashier is the truth.

### Stock movements {#stock-movements}

**Inventory → Stock movements** is the history behind every tracked count —
the answer to "the shelf says four and the console says six, what happened?"

Four things write to it and they all appear in one list, newest first: a paid
sale, a canceled order putting stock back, a point-of-sale sale at the
register, and any hand adjustment you make from the products hub (a restock, a
correction, damage or a refunded return).
Each row carries **when**, **which product** (and variant, when the product has
options), **how much the count changed**, the **reason** — Sale, Refund return,
Restock, Correction, Damaged, Order canceled — and the **source** that wrote
it.

The table's toolbar narrows it: **Filters** offers **Product** and **Reason**
(is, or is any of), **When** (a date or a range of dates), **Order** by its
id, and **Location**, picked from your locations. Each filter in force shows as a chip above the
table; see
[Filter and search a list](../../getting-started/console-tour.md#filter-and-search).
There is no search box: a movement names its product by id, so you pick the
product from the **Product** filter instead.

Every filter reaches the whole history, however far back it goes, and the
pages under the table are pages of the answer. The **Product** filter offers
the first 500 products of your catalog to pick from. A combination too large
for one query — many products and many reasons at once — is not applied, and a
notice above the table names the filter it left out.

:::note A change and an applied change can differ
A row shows two numbers when they disagree. The first is the change that was
asked for; the second is what the count could actually give up. They differ
when a product with backorders allowed sells past zero — three sold against a
count of zero moves the count by nothing, and both numbers are shown so the
discrepancy is legible rather than silently rounded away.
:::

## Gift cards & store credit {#gift-cards}

**Gift cards** lists every card your store has issued, what is left on each
one, and what that adds up to. Pro plan and up.

Cards arrive two ways:

- **A shopper buys one.** A gift-card purchase mints a card with a code at the
  moment the payment settles.
- **You issue one by hand.** Enter an amount and, optionally, an email address
  and the code is created and mailed to that person. This is the goodwill
  gesture and the service-recovery path — a refund you would rather keep as
  store credit.
- **You import them.** Moving from another platform, **Import** issues one
  card per row of a file, under the codes your shoppers already hold, once
  you have typed back the total. Importing takes a workspace owner or admin, or
  an admin of the site. See
  [Import and export store data](store-import-and-export.md#gift-cards).

Balances apply automatically at checkout; a shopper enters the code and the
card is drawn down by what the order uses. **Search by code or email** finds a
card anywhere in the list, not only on the page in front of you: type the start
of its code (with or without `GC-`) or a word of the recipient's address. Search
matches one word at a time and reads the first 12 characters of it.

:::caution Outstanding balance is a liability, not revenue
The **outstanding** total at the top is money customers have already paid you
and have not yet spent. It is store credit you owe against future orders, and
it belongs on the liability side of your books — not in a sales figure. Cards
are counted at zero or above, so a card that has somehow gone negative cannot
flatter that total downward.
:::

**Voiding** a card zeroes whatever is left on it. The holder can no longer
redeem it and the action cannot be undone, so you are asked to confirm the
remaining amount first.

## Recovery & alerts {#recovery-and-alerts}

The **Recovery & alerts** card, in the **Orders** section of the products hub,
shows the abandoned-checkout reminders and back-in-stock alerts Aglyn sends for
you. There is nothing to set up.

They are two queues the storefront fills and Aglyn drains for you, both visible
so you can see they are moving.

**Abandoned checkouts** — a shopper who reached checkout, entered their email
and left. Aglyn emails them once, with a link back to the cart they had built,
about fifteen minutes after that checkout has been idle for an hour. A checkout
that gets completed stops reminding itself, and one that is never completed is
given up on after seven days. The card shows how many are due a reminder, how
many are still inside the first hour, and how many have already been reminded,
with the five most recent open checkouts named. Pro plan and above.

**Back-in-stock alerts** — anyone who used *"Notify me when it's back"* on a
sold-out product is emailed once its stock goes above zero. The count of
shoppers waiting is a demand signal worth restocking against. Available on
every plan that includes commerce.

Every figure is counted across the whole queue, however long it is, and
counted again when a checkout changes. Until a count arrives its chip shows a
dash rather than a zero.

Both are read-only here on purpose. Sending is the scheduled job's to do, and a
"send now" button would race it for a reminder you cannot un-send.

## Orders

Every paid checkout becomes an order with a sequential number, line-item
snapshots, totals, and a timeline:

- **Statuses**: pending → paid → fulfilled (or partially) → delivered, with
  cancel/refund exits guarded by a status machine. The seven of them, and the
  labels the console shows, are in [Statuses and channels](#order-statuses).
- **Fulfill with tracking**, in one shipment or several, print **packing slips** and
  **invoices**, and add internal notes — see
  [Fulfillment, returns and webhooks](orders-and-returns.md).
- **Ship with the tools you already use**: [ShipStation](use-shipstation.md)
  imports your orders and sends each shipment back,
  [ShippingEasy](use-shippingeasy.md) receives each order as it is paid and
  sends each label back, and
  [Pirate Ship, Shippo or EasyPost](use-pirate-ship.md) work through a
  spreadsheet out and a file of tracking numbers back.
- **Returns**: buyers ask from their account or the order-status page, and you
  approve, receive with restock and refund — see
  [Returns](orders-and-returns.md#returns). **Order webhooks** send each order
  event to your own systems — see [Order webhooks](orders-and-returns.md#order-webhooks).
- **Refunds** (full or partial) go through Stripe, come out of your Stripe
  balance, and return the platform fee on the refunded share. Refunding needs the **Refund orders** permission. By default, that's an
  admin of the site who is also a member of the whole workspace: a workspace owner
  or admin, or a member given access to every site. A collaborator invited to this
  one site as its admin can run the till and fulfill orders, but can't send money
  back out of the business unless the site grants them **Refund orders**.
- **Chargebacks** are shown apart from refunds. When a shopper disputes a
  charge with their bank, the order gets a **Chargeback open** badge and the
  list warns you with the date Stripe needs your evidence by — answer it in
  your Stripe Dashboard, because an unanswered dispute is decided for the
  shopper. If the dispute is lost the money is reversed, the order reads
  **Charged back** rather than Refunded, and the buyer loses the downloads,
  membership and verified-purchase review a refund would have withdrawn. A
  dispute you win reverses nothing. Filter the list by **Disputes** to find
  either.
- **Draft orders**: build an order in the console and send the buyer a
  payment link (Shopify parity). Requires an active plan with commerce — see
  the note below — and a connected Stripe account, since the buyer pays on a
  Stripe page. Without one, the **Draft order** dialog says so and links to
  **Payments**. After paying, the buyer lands on the order's status page on
  your site; if they back out, they land on your site's home page. The Stripe
  page lapses after a day; [send the invoice](orders-and-returns.md#send-invoice)
  for a pay link that keeps working.

### The Orders page {#orders-screen}

Open your site's **Products** hub and choose the **Orders** tab. Before your first
sale the tab is an invitation rather than a table: it explains where orders come from
and offers **Draft order**, so you can invoice a customer you already have. The
table and **Export orders** appear once there are rows to filter.

The table filters through its own toolbar. **Search** matches the start of a word
in the order number (`1042` or `#1042`), the buyer's email address (`jane`, `acme`,
`acme.com`) or the name of any item on the order. It reads one word at a time.
**Filters** offers:

| Filter | Choices |
| --- | --- |
| **Order** | The order number, or its start, typed. |
| **Product** | One or more products — matched against every line item, so carts, POS and draft orders are found too. The choices are your first 100 products. |
| **Date** | On, before or after a day — the order date. |
| **Status** | One or more of the seven below. |
| **Channel** | One or more of the six below. |
| **Customer** | **is** a whole email address, or **contains** part of one — `acme.com` finds every buyer at a company. Filled in for you when you arrive from a contact's page in the CRM. |
| **Disputes** | **Open dispute**, **Charged back**, **Dispute won** or **Dispute closed**. |

Each filter in force shows as a chip above the table; remove the chip to clear
it. The filters and the search run across **every** order in the store, newest
first, and the footer pages through what they match; see
[Filter and search a list](../../getting-started/console-tour.md#filter-and-search).
The search, **Customer contains**, **Order** and **Product** can't be combined with
each other: add a second one and a notice above the table says it is not applied,
rather than showing a partial answer. The same notice refuses **is any of** choices
across Product, Status, Channel and Disputes that multiply past thirty combinations.
Beside the table, **Export orders** writes every
order the filters and the search match, however many there are, with the fields
you pick (see [Import and export store data](store-import-and-export.md#export)), and
**Draft order** builds an order by hand and sends the buyer a payment link.

**Disputes is its own filter, not a status.** An open dispute sits on an order that is
still **Paid**, and a lost one sits on **Refunded** beside every ordinary refund, so
folding either into Status would make that control select the wrong rows.

The table has six columns:

| Column | What the cell holds |
| --- | --- |
| **Order** | The order number, with the first line item underneath — `Blue Mug +2 more` when there is more than one. |
| **Customer** | The buyer's email, or `—` when there isn't one. |
| **Channel** | Online, POS, Draft, Subscription, Marketplace or Quote. |
| **Total** | The **net** amount — what you charged, **less anything refunded**. |
| **Status** | The status pill, plus a dispute chip and its evidence deadline when there is one. |
| **Date** | The order date, with the time underneath. |

**Total is net, and this is the column to read carefully.** A $100 order with a $30
refund shows **$70**, and a second line appears under it reading **$100.00 less
refunds** — the gross figure, so you can see both without opening the order. An order
with no refund shows one figure and no caption. Reconciling against a Stripe payout
means reading the caption, not assuming the big number is what was charged.

Clicking a row opens the order's dialog. When the order carries the buyer's address,
the dialog offers **View customer in CRM** — the [CRM's](../../content-and-data/crm/overview.md)
Contacts list asked for that address, which moves straight on to the person's record.
The CRM links back: **Open order** on a captured entry of a contact's timeline opens
this list with that order's dialog already open (`?order={id}`), reading the order on
its own when it is not on a page the list has loaded, and the order count on
the contact's header opens this list filtered to their address.

### Statuses and channels {#order-statuses}

Statuses render as colored pills, and the color is part of the message:

| Status | Pill | Color |
| --- | --- | --- |
| `pending` | **Pending** | Neutral gray — an unpaid order is not a problem, it is not money yet. |
| `paid` | **Paid** | Green. |
| `partially_fulfilled` | **Partly fulfilled** | Amber — something is still owed to the buyer. |
| `fulfilled` | **Fulfilled** | Blue. |
| `delivered` | **Delivered** | Blue. |
| `cancelled` | **Canceled** | Neutral gray. |
| `refunded` | **Refunded** | Red. |

The left column is the value in the API and the CSV; the middle one is what the
console shows. They differ in one place — `partially_fulfilled` displays as **Partly
fulfilled** — so a filter or a script written against the label will miss it.

Red and gray are reserved deliberately. Canceled and refunded are the states worth
spotting in a scan of fifty rows, and coloring pending as a warning would spend that
attention on orders that are merely young.

Six channels say where the sale came through:

| Channel | Label |
| --- | --- |
| `online` | **Online** — the storefront. |
| `pos` | **POS** — the in-person register. |
| `draft` | **Draft** — an order you built and invoiced. |
| `subscription` | **Subscription** — one order per paid cycle of a *physical* subscription product. |
| `marketplace` | **Marketplace** — an order from an outside marketplace you sell on. |
| `quote` | **Quote** — a [quote](quotes-and-proofs.md) the customer paid. An unpaid quote is not listed. |

### The money tiles {#order-money-tiles}

Three figures sit above the table: **Revenue · 30d**, **Orders · 30d** and **Avg order
value**. Each carries a percentage change measured **against the previous 30 days** —
hover it for that caption.

:::info Plan availability
The tiles need the commerce analytics entitlement — **Pro and above**. **The table
itself is not gated**: a list of your own orders is not a paid feature, and every
filter, the CSV export and draft orders work on any plan that can sell at all.
:::

Two behaviors here look like bugs and are not:

- **Pending and canceled orders are left out of the tiles.** Neither is money: one
  has not been paid and the other never will be. So the tile count can be lower than
  the number of rows you are looking at. Refunds are handled differently — they are
  **subtracted** rather than dropped, so a refund inside the window pulls revenue and
  the delta down, which is the point of showing them.
- **A tile with no prior period shows no percentage at all** — not `+100%`, not `+0%`,
  not a dash. A first sale has no growth rate, and every way of drawing one is a claim
  that isn't true. The same rule governs the
  [traffic delta in analytics](../../marketing-and-automation/analytics/overview.md#traffic-delta).

:::caution The tiles summarize recent orders, not your books
The tiles read the last 60 days of orders on their own, apart from the table and its
filters, up to the 500 most recent — the same bound as the commerce analytics card.
A store past that many orders in 60 days is reading a slice, and a line under the
tiles says so. Use **Export orders** and your Stripe payouts to reconcile; use the tiles
to see which way the last month went.
:::

### If a dispute is lost, the money comes out of your Stripe balance {#a-lost-dispute}

Worth knowing before it happens, because it is money leaving an account you
already received it into:

![The Orders card with an order marked Charged back beside its Refunded status, its total reduced to $0.00 less refunds, and the table's own Filters and Search controls above the list](/img/commerce/order-charged-back.png)

The order keeps its **Refunded** status and gains a **Charged back** badge beside
it — the pair is deliberate. The money did leave, so the order is refunded; the
badge is what tells you the merchant did not choose it.

- **The dispute is on your own Stripe account.** The sale was charged there, so
  when a dispute is lost Stripe takes the amount from your Stripe balance.
- **The full sale amount comes back, not the amount after our commission.** On
  a $100 sale you kept $95 and Aglyn took $5; a lost dispute takes back the
  whole $100, because that is what the shopper's bank took. This is the same
  treatment Shopify, Etsy, eBay, PayPal and Square apply to a chargeback, and
  it is **different from a refund you issue yourself** — on a refund, Aglyn's
  commission is returned to you.
- **Stripe's dispute fee is billed to your Stripe account**, at Stripe's
  pricing for your account. It does not appear on your order.
- **You are notified** when the reversal happens, so the first you hear of it is
  not a shortfall in a payout you were expecting.
- **The reversal can push your Stripe balance negative** if you have already
  been paid out and nothing new has come in. Stripe recovers a negative balance
  from your next payouts. It does mean your next payout can be smaller than the
  sales behind it, which is normal and not an error.
- **Answer disputes promptly.** An unanswered dispute is decided for the shopper
  by default, so the deadline on the order row is the whole game. Evidence is
  submitted in your Stripe Dashboard.

:::note On a platform-managed (Express) account
A store that set up payments earlier is paid out at the time of each sale, so
a lost dispute reverses that payout: the full sale amount is pulled back from
the connected Stripe account, not absorbed by Aglyn. Aglyn pays the card
network's dispute fee (around $15) on those accounts, and it never appears on
the order or the payout.
:::

:::info Selling needs a plan with commerce
Storefront checkout, POS, **draft orders**, and **reservation deposits** all
check your plan at the moment of the sale, not just when the feature was
switched on. If your plan lapses or you move to one without commerce, these
answer "Selling is not enabled" and stop creating payment links — even though
the commerce plugin is still enabled on the site. Turning the plugin on is your
switch; including commerce is your plan's. See
[downgrading](/workspace-and-billing/billing-and-plans/downgrading-and-canceling#what-changes-on-a-downgrade).
:::

![A draft order refusing to create a payment link with a message that selling is not enabled, on a plan without commerce](/img/commerce/selling-not-enabled.png)

## Payment methods

The **Payment methods** card, on **Products → Payments**, chooses what shoppers may
pay with besides a card, once your Stripe account is connected on the
**Payments** card. Cards are always on. Every other method is on unless you turn it off,
except stablecoins, which you turn on. Stripe shows a method only on orders it
suits: the right currency, an amount inside its limits, and a shopper in a
country it serves.

| Method | What the shopper needs | Limits |
| --- | --- | --- |
| Apple Pay | Safari on a Mac, iPhone or iPad with a card in Apple Wallet | Same as cards |
| Google Pay | Chrome or an Android device with a card in Google Pay | Same as cards |
| Link | A card or bank saved with Link | Same as cards |
| Cash App Pay | A US shopper with Cash App | USD only |
| Amazon Pay | An Amazon account with a saved card | USD only |
| Stablecoins | A crypto wallet holding USDC or another supported stablecoin | USD only, up to $10,000 |

The card only lists the methods the platform offers. A method missing from
your card is not available for storefronts yet.

**Your Stripe account decides the rest.** Your sales are charged on your own
Stripe account, so the methods a shopper sees also follow that account's
payment method settings in your Stripe Dashboard. A method you turn on there
and that the card does not list, such as bank payments, can appear at checkout
when the order qualifies. Turning a method off on this card keeps it off your
checkout whatever your Stripe account allows. Stripe bills each method at
Stripe's standard pricing for your account.

**No checkout offers buy-now-pay-later.** Klarna, Afterpay and Affirm are left
out of every place a customer pays you: storefront checkout, bookings,
reservation deposits, quotes, invoices, draft order links and the register's card link,
even when they are on in your Stripe account.

:::note On a platform-managed (Express) account
A store that set up payments earlier is offered the methods on this card that
the platform's own Stripe settings allow, and every one of them costs no more
than a card, so the processing passed through on each sale is Stripe's card
rate, 2.9% + 30¢ (see
[Platform fees](../../workspace-and-billing/billing-and-plans/overview.md#platform-fees)).
:::

Anyone holding **Manage orders**
can read the card; changing it takes **Manage payment methods**, which a site's admins
hold by default.

Until Stripe is connected, each method you have on reads **Connect Stripe
first**, and a note at the top of the card links to the **Payments** card
above it, where you connect. You can still choose your methods in the
meantime; they show at checkout once Stripe is connected and approves them.

**What each chip means.** Cash App Pay, Amazon Pay and stablecoins also need Stripe to enable them on your Stripe account. Saving the
card asks Stripe for that. **Stripe is reviewing** means it is still checking,
and **Stripe needs more details** means Stripe wants more information. The
organization owner presses **Finish in Stripe** on that method to give it.
A method Stripe has not enabled on your account may not be offered to shoppers.

**Apple Pay needs your domain registered with Stripe.** Aglyn registers your
custom domain when you connect it, and your aglyn.app address on its first
in-page checkout. The **Wallet domains** list on the card shows each one.
Disconnecting a domain removes its registration.

**Where the choices apply.** Your choices apply to the in-page checkout, to
cart and Buy now checkouts, to payment links from draft orders, and to
reservation deposits. On Stripe's own hosted page, which draft-order payment
links use, Apple Pay and Google Pay follow the shopper's device and cannot be
turned off.

**Stablecoins.** You are paid in USD. Refunds go back to the shopper's wallet as
stablecoins, and these payments cannot be disputed.

Turning a method on or off never changes your fees.

## Shipping & taxes

- **Shipping zones** own countries ('*' = rest of world); rates are flat,
  free-over-subtotal, or subtotal/weight tiers; optional local pickup. See
  [Shipping](./shipping.md).
- **Taxes**: manual per-region rates (state beats country, VAT-style
  inclusive pricing supported) or **Stripe Tax** automatic calculation;
  products can be tax-exempt.

### Tax settings {#tax-settings}

The **Taxes** card, on **Products → Taxes**, decides how your store charges
sales tax: rates you enter, Stripe Tax, or none at all. Checkout stays off until you choose an option and save, so no order
is taken that cannot be taxed correctly.

You can answer it before your first sale in three places:

- **Create site** asks **Do you charge sales tax?** when you make a site. **No** saves
  **Don't collect sales tax**, **A fixed rate** saves **Manual rates** with your rate for
  your country (and state), and **Stripe Tax** saves **Stripe Tax (automatic)**. Leave it,
  and you decide here later.
- The register, in the console and in the Aglyn POS app, shows **This store has not set up
  sales tax yet, so the register can’t take a sale.** above **Charge** until you decide.
  A person who may change the store's settings (the **Edit the site** permission) gets
  **Decide sales tax**, which opens this card; everyone else is asked to fetch the store
  owner. It goes away once you save.
- **Card readers** in the Aglyn POS app lists **Sales tax** under **This store**:
  **Ready** once the register can sell under your choice, **Needed** before, with the
  same **Decide sales tax**.

The register can't calculate **Stripe Tax (automatic)** for an in-person sale, and
**Manual rates** need the origin country. With either of those unfinished, the register
and **Card readers** show the register's own reason in place of the first sentence, so
you know before a sale is refused.

1. Choose the **Calculation**:
   - **Manual rates** — you enter the rates.
   - **Stripe Tax (automatic)** — Stripe works out the tax for each buyer's
     location at checkout, on your own Stripe account. Turn on Stripe Tax in
     your Stripe Dashboard first (**Settings → Tax**: your head office address,
     a preset product tax code, and at least one registration). Until it is
     active there, checkout refuses with "This store is finishing its sales tax
     setup." Stripe bills Stripe Tax to your Stripe account. A store on a
     platform-managed (Express) account skips this step: its Stripe Tax runs
     against Aglyn's registrations.
   - **Don't collect sales tax** — no tax is added to any order, and orders
     still go through. Choose it when you have no obligation to collect.
2. For manual rates, enter the **Origin country** and **Origin state**: where
   the store ships or sells from. It is not the address Aglyn bills your
   workspace at, and not where your payouts go.
3. Select **Add rate** for each region you collect in: a **Country**, an
   optional **State**, the rate in **%** and the **Label** buyers see. A state
   rate beats a country rate.
4. Turn on **Prices include tax** if your prices already include it, VAT-style.
5. Optionally set a **Lodging tax** rate for reservations (see below) and a
   **Service tax** rate for paid bookings (see
   [Bookings](../bookings/overview.md#service-tax)).
6. Select **Save tax settings**.

What the store has collected is reported on the
[Storefront sales tax](#storefront-sales-tax) card. A store that uses Avalara
or TaxJar sets that up separately: see [Tax services](./tax-services.md).

**Ask Aglyn AI.** You can ask [Aglyn Assist](../../ai/assist-builds.md) to set up tax, such
as *charge 8.25% Texas sales tax, we sell from Austin*, *calculate tax automatically* or
*we don't collect sales tax*. It saves what this card saves, and works as soon as you
confirm the plan:

- It enters only a rate you state. If you ask to *set up tax* without saying how, Aglyn AI
  asks you instead of choosing a rate or an option for you.
- Manual rates need the origin country, so Aglyn AI asks for it rather than leave
  checkout unable to tax.
- Lodging and service tax rates are left as they are. Avalara and TaxJar need your account
  details, so you connect them yourself.
- It costs no AI credits.
- Asking Aglyn AI for these changes takes the **Publish site content** permission, which a
  site's admins and editors hold by default. An author can still make them on the card.

### Lodging tax on reservations

A stay is not goods. The sales-tax settings above configure a **goods** rate
resolved against an address; occupancy (lodging/hotel) tax is a separate
regime with its own rates, its own registration and its own return, so
reservations do not use them.

**Lodging tax**, on the **Taxes** card (**Products → Taxes**), is where you set your own rate
for it. It is **off by default** — leave it blank and reservations charge no
lodging tax, exactly as before.

When you set a rate, Aglyn adds it to the reservation charge as its own
receipt line using the label you choose, and records the amount and the rate
on the reservation. It is always **your own rate**: Stripe Tax cannot compute
occupancy tax from a reservation session, so a store using Stripe Tax for
goods still sets this one by hand.

:::warning Aglyn does not provide tax advice
Aglyn applies the rate you enter and records what was charged. It does **not**
determine whether lodging tax applies to you, at what rate, or where it should
be paid. Confirm your obligations with a qualified tax professional.
:::

**Deposits.** A reservation usually charges a deposit rather than the whole
stay, and the rate is applied to **the amount actually charged** — the
deposit. Aglyn does not decide whether your jurisdiction wants occupancy tax
on the full stay at booking, on the deposit, or at check-out. If tax is due on
more than the deposit, collect the difference the way you collect the rest of
the balance.

### Storefront sales tax

**Analytics → Storefront sales tax** shows what your storefront collected in a
period. Until this existed, the number was recorded on every taxed sale and
shown to you nowhere — you could open one order at a time and read its Tax
line, and that was all.

The report **groups the figures by how each was calculated**, and never adds
them together:

- **Tax Stripe calculated against Aglyn's registrations** — automatic tax was
  on, Stripe computed the rate against registrations on Aglyn's platform
  account, and Aglyn holds what was collected. Only stores on a
  platform-managed (Express) account have sales here.
- **Tax your store calculated at your own rate** — automatic tax was off, and
  the rate came from the tax settings you configured, applied to your own
  declared origin.
- **Tax Stripe calculated against your connected account** — automatic tax was
  on and Stripe named your Stripe account as the liable party. Stripe Tax on a
  store's own Stripe account lands here.

Each group breaks down by jurisdiction, with the sales, the taxable base
Stripe stated, and the tax.

:::warning Aglyn does not provide tax advice
A store that sells on its own Stripe account owns the tax on its sales: it
calculates, collects, files and remits it. For a store on a platform-managed
(Express) account, Aglyn acts as a **marketplace facilitator** for storefront
sales, and where applicable law gives Aglyn a collection obligation it
calculates, collects and remits that tax itself — added on top at checkout,
held by Aglyn, and never transferred to the store's connected payment account.
That is the first group above. Tax your store calculated at your own rate, and
tax Stripe named your Stripe account liable for, stay yours.

Aglyn still does not print a per-jurisdiction verdict for your business:
Terms of Service §10.7 binds Aglyn only where it actually has an obligation for
the transaction in question, which is a per-sale test rather than a fact about
a merchant. Confirm your obligations with a qualified tax professional.
:::

Two things the figures do not yet include, both stated on the card itself:

- **Refunds are not reflected.** A refunded sale keeps its full tax, so the
  figures over-state whenever you have refunded in the period.
- **A sale whose taxable base Stripe did not state** is counted in the tax
  total but not in the taxable base, and the card says how many.

### Destination coverage

Checkout collects a shipping address in **the countries your zones name**.
A rest-of-world zone opens it to every country Stripe can ship to, New
Zealand and Ireland included. A store that has set up no shipping collects an
address for the United States, Canada, United Kingdom, Australia, Germany and
France, as before. Checkout charges the rate that destination resolves to and
never a rate belonging to another zone, so the zones you save decide what
checkout can do:

- **A destination no rate reaches is refused.** The shopper is told the store
  does not ship there, rather than being posted a parcel you priced nothing
  for. The **Coverage** line under Shipping settings names those countries as
  you edit, and offers to add a rest-of-world zone.
- **Rates that differ by destination make checkout ask.** The cart shows a
  "Ship to" selector with its other fields from the start, and the product
  page reveals one before it can price a parcel. A single zone, or a single
  rest-of-world zone, asks the shopper nothing.
- **No rates at all is a valid setup**, not a gap: the store charges no
  shipping and refuses nobody.
- **Payment links price a parcel too.** A draft order you invoice a customer
  for charges the same rates, collects the same address, and asks you the same
  "Ships to" question in the draft dialog when your rates differ by
  destination.
- **In-person sales charge no shipping.** A register has no destination to
  price against — cash, card and room-folio sales all settle at the counter —
  so a POS sale is items and tax. Raise a draft order for anything you post.

A zone that names a country **hides the rest-of-world zone for it** — so a
"Europe" zone with no rates on it refuses Europe even when a `*` zone exists.
Cover a destination by pricing a rate on the zone that claims it.

## Pickup and local delivery {#pickup-and-local-delivery}

Buyers can choose to **pick up** an order at one of your locations, or have
**your own driver deliver it**, instead of shipping. Pickup is turned on per
location, with its hours and arrival instructions; local delivery has zones by
postal code, each with a fee, a minimum order and a free-over amount, and the
delivery times buyers book at the cart. The **Pickup & delivery** card on the
Orders page lists what to prepare, what is waiting to be collected and what is
out for delivery, and the buyer is emailed at each step. See
[Pickup & local delivery](./pickup-and-local-delivery.md).

## Dropshipping

Add a **supplier** on the **Dropship suppliers** card, assign it to the
products it ships, and each paid order is sent to it by email or webhook with a
link to record the tracking, which marks its items shipped. Pro plan and above.
See [Dropship suppliers](./dropship-suppliers.md).

## Store settings {#store-settings}

The **Store settings** card, on **Products → Checkout**, sets the pages product and
collection links open, the currency prices show in, guest checkout, your terms
link and the receipt footer.

1. Choose the **Product page template**: a page you designed with the **Product
   detail** block, rendered at `/products/{slug}` for every product. With
   **None**, product links lead nowhere. See
   [The product page template](../../guides/commerce-end-to-end.md#the-product-page-template).
2. Choose the **Collection page template**, a page with a **Product grid**,
   rendered at `/collections/{slug}`.
3. Leave **Currency** at USD; charges settle in USD. To show and charge
   prices in other currencies too, use the **Currencies** card beside it: see
   [Sell in other currencies](./currencies.md).
4. Turn on **Allow guest checkout** to let buyers pay without an account.
5. Optionally enter a **Terms URL**, linked from checkout, and a **Receipt
   footer**.
6. Select **Save store settings**.

Taxes and shipping have their own pages, **Taxes** and **Shipping & delivery**. Store password and maintenance mode
live under Site Protection.

### Pause online orders {#pause-online-orders}

Need a break from online sales, for a holiday, a busy season or while you
restock? Turn on **Pause online orders** in the **Online orders** card, on
**Products → Checkout**.

While orders are paused:

- Your products, prices and choices stay on your site, and your product grids,
  collections and search still show them.
- **Add to cart**, **Buy now** and **Subscribe** are turned off, and each product
  page says online orders are paused. When a product offers a free mockup, the
  mockup button becomes the main way to reach you; otherwise the page asks
  customers to contact you.
- Customers can't check out a cart or book a stay online.
- In-person sales on your registers, the kiosk and the point-of-sale apps,
  invoices, quotes and their pay links, and orders you create yourself all keep
  working.

Turn the switch off to take online orders again. Your site updates right away.

## Discounts and coupons {#discounts-and-coupons}

Money off lives on the **Promotions** tab of your site's **Products** page.
[Discounts and coupons](./discounts-and-coupons.md) is the full setup guide.

### Discounts {#discounts}

Discounts are codes shoppers type at checkout, or automatic promotions with
nothing to type, for a percent off, an amount off or free shipping, with an
optional minimum, use limit and dates. See
[Add a discount](./discounts-and-coupons.md#add-a-discount).

### Coupons {#coupons}

Coupons are the older, simpler percent-off codes, with an optional use limit
and expiry date. See [Coupons](./discounts-and-coupons.md#coupons).

## Commerce at a glance {#commerce-glance}

The **Commerce** card on your site's overview and Analytics pages shows the last
30 days of sales at a glance: revenue, orders, average order value, and how many
products are low on stock.

It appears once the site has a product or an order, and the figures need the
Pro plan or above; on a lower plan the card says so, and every order is still
recorded. Revenue counts paid orders less what was refunded, and leaves out
test-mode orders. The card lists the five latest orders, and **Open store**
takes you to the products hub.

## Commerce analytics {#commerce-analytics}

The **Commerce analytics** card, in the **Analytics** section of the products
hub, shows the last 30 days of revenue, orders and average order value, a
14-day revenue trend and your top products. Pro plan and above.

Nothing needs setting up: the figures come from your orders. Refunds are taken
off, and pending, canceled and test-mode orders are left out.
Storefront events such as `view_item`
and `add_to_cart` also go to your site's Google Analytics when it is connected.
The [Storefront sales tax](#storefront-sales-tax) card sits beside it.

## Step-by-step setup guides

Start to finish, each with a free PDF to print or send to whoever sets it up:

- [Set up payments and sales tax](turn-on-payments-and-sales-tax.md)
- [Send quotes and proofs customers pay online](send-quotes-and-proofs.md)
- [Set up your POS and card readers](point-of-sale-and-card-readers.md)
- [Send your sales to QuickBooks Online](send-your-sales-to-quickbooks.md)

## Related

- [Product catalog](catalog.md)
- [Sell in other currencies](currencies.md)
- [Use ShipStation with Aglyn](use-shipstation.md)
- [Use ShippingEasy with Aglyn](use-shippingeasy.md)
- [Use Pirate Ship with Aglyn](use-pirate-ship.md)
- [Billing & plans](../../workspace-and-billing/billing-and-plans/overview.md)
- [Bookings & scheduling](../bookings/overview.md)
