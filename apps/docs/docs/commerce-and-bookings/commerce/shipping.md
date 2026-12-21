---
sidebar_position: 4
title: Shipping
description: Shipping zones and rates, local pickup, and the postal address each inventory location ships from.
---

# Shipping

Shipping is set up on **Products → Shipping & delivery**, on the **Shipping** card. Every
order that ships is priced from the zones and rates you save there, at the
storefront's cart, on a product's Buy button, and on a draft order's payment
link.

## Zones and rates

The **Shipping** card, on **Products → Shipping & delivery**, prices every parcel: group the
countries you ship to into zones, then give each zone one or more rates.

1. Under **Zones**, select **Add zone**, enter a **Zone name**, and pick its
   **Countries** by name (start typing "New Zealand"), or pick **Rest of
   world** for everywhere else.
2. Under **Rates**, select **Add rate**, choose its **Zone**, give it a
   **Name** buyers see (a rate without one is dropped at checkout), and choose
   its **Type** and price.
3. Optionally turn on **Offer free local pickup**.
4. Check the **Coverage** line, which names any destination no rate reaches,
   then select **Save shipping settings**.

A **zone** owns countries; **Rest of world** covers every country no other
zone names. Checkout collects an address only in the countries your zones
name, so to sell to New Zealand, the UK or the EU, add a zone for them (or a
rest-of-world zone) with a rate. A **rate** belongs to
one zone and prices a parcel in one of four ways, and can be limited to some
orders with [conditions](#rate-conditions):

| Rate type | What the shopper pays |
| -- | -- |
| Flat | One price. |
| Free over subtotal | One price, or nothing once the cart reaches the subtotal you set. |
| Subtotal tiers | The price of the first tier the cart's subtotal fits under. |
| Weight tiers | The price of the first tier the cart's weight fits under. Weight is each variant's weight times its quantity. |

**Local pickup** adds a free collection choice beside your rates. It does not
widen where you ship: a destination no rate reaches is still refused.
To let buyers choose which location to collect from, with pickup hours and a
ready-for-pickup email, turn on pickup for the location instead: see
[Pickup & local delivery](./pickup-and-local-delivery.md).

If you [sell in other currencies](./currencies.md), a **Flat** or **Free over
subtotal** rate can also carry its own price, and free-over subtotal, in each
of them. Leave those blank to convert from your store currency.

### Rate conditions {#rate-conditions}

Any rate except a carrier rate can carry a condition, so it is offered only to
some orders. Under the rate, select **Add conditions**, then choose:

- **Based on order price**: a **Minimum order price** and/or a **Maximum
  order price**. The order price is the items before discounts.
- **Based on item weight**: a **Minimum weight** and/or a **Maximum weight**,
  in grams.

Leave either figure blank for no limit; both limits count as inside. If you
sell in other currencies, an order-price condition can carry its own figures in
each of them, and a blank one converts from your store currency.

Checkout offers the shopper every rate of their zone whose condition the order
meets, cheapest first. If the order meets none, checkout says shipping is not
available for it. For example, to offer free shipping over $150 beside rates
by weight, keep your **Weight tiers** rate and add a **Flat** rate at $0 named
"Free shipping" with a minimum order price of $150: orders of $150 or more see
it first, and smaller orders never see it. Select **Remove conditions** to
offer a rate to every order again.

Checkout charges only the rates of the zone the destination falls in, and
narrows the address it collects to that destination, so a shopper cannot pick
another zone's cheaper rate. The [destination coverage](./overview.md#destination-coverage)
rules explain what your zones make checkout ask and refuse.

## Ask Aglyn AI {#ask-aglyn-ai}

You can ask [Aglyn Assist](../../ai/assist-builds.md) to set up shipping in plain words,
such as *free shipping over $50, otherwise $5 flat in the US*, *add $15 express to
Canada* or *stop shipping to the UK*. The plan card lists each change, and **Confirm
plan** saves it.

- Aglyn AI saves exactly what this card saves: a zone with its countries, and a flat,
  free-over-subtotal, subtotal-tier or weight-tier rate in it. A zone or rate you already
  have is changed in place, found by its name.
- It uses only the prices you give. A rate you do not price is not added; Aglyn AI asks
  instead.
- If the change leaves some destinations with no rate, the build says so, as the
  **Coverage** line does.
- Changes work as soon as they are saved, like a save on this card. They cost no AI
  credits.
- Asking Aglyn AI for these changes takes the **Publish site content** permission, which a
  site's admins and editors hold by default. An author can still make them on the card.

## Where parcels ship from

Each **inventory location** (the **Inventory locations** card in the store's
settings) can carry a postal address: click its row, or open the ⋮ menu on the
row and choose **Add address** (**Edit address** once it has one). The address is the street, an optional apartment or suite,
city, state or region, postal code, the two-letter country code and a phone
number, saved beside the location's name.

## Labels and live carrier rates {#labels-and-live-carrier-rates}

Buying carrier labels from your orders, live carrier rates at checkout and
carrier tracking are rolling out. See
[Shipping labels and live carrier rates](./shipping-labels-and-live-rates.md),
and [Ship with your own Easyship, Sendcloud or ShipperHQ](./ship-with-your-own-easyship-sendcloud-or-shipperhq.md)
to use an account of your own.
