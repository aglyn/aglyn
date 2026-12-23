---
sidebar_position: 2
title: Product catalog
description: Products with options and variants, categories, tags, and manual or smart collections.
---

# Product catalog

The catalog (AGL-276) is the foundation of Aglyn commerce: every storefront
block, checkout, and order line points back at these documents.

![The product catalog](/img/commerce/products-page.png)

## Products, options, and variants

A **product** is what you manage; a **variant** is what a customer actually
buys. Products define up to **3 options** (like Size or Color, each with up
to 25 values), and the products hub expands them into a variants matrix — up
to **100 variants** per product, each with its own SKU, barcode, price,
compare-at price, weight, image, and inventory count. Choices that don't need
their own stock, like walls or printing on a canopy, are
[add-ons](#add-ons) instead, and they don't count toward the 100.

- **Types**: `physical` (shippable), `digital` (delivered as downloads, with
  one link per file in the receipt and in the customer's account), or
  `service`.
- **Status**: `draft` (invisible to visitors), `active`, or `archived`. Draft
  and archived products can't be bought online, from the cart or with Buy now.
  A product created for you rather than added in the editor — a proposed
  product, for one — starts as a draft with no photo, at the price it was given
  (an AI proposal's suggested price) or else a default price, for you to change. It counts toward your plan's product
  allowance like any other product.
- **Pricing**: a variant with a **compare-at price** above its price shows a
  sale badge on storefront blocks.
- **Inventory**: leave blank for untracked, `0` means sold out — the same
  semantics the original product block used. Stock is **not** tracked on a
  **digital or service** subscription-only product: nothing decrements it,
  on the first charge or on any renewal, so the field is disabled there. A
  **physical** subscription tracks normally — every paid cycle decrements
  one unit per box shipped — and *Both — buyer chooses* keeps tracking on
  the one-time sales.

Products created with the earlier single-price product block are lifted
into this model automatically as a single default variant — nothing breaks
and no migration step is needed.

## The product list {#product-list}

**Products → Catalog** lists your products, one row each. Click a row to open
the product in the editor. To open it in a new tab instead, Cmd-click it
(Ctrl-click on Windows), Shift-click it or middle-click it. Every column
header sorts the list.

Each row has one **⋮** menu. Every row has the same menu, with the actions
that apply to that product:

- **Edit** opens the product in the editor, as clicking the row does.
- **Duplicate** copies the product as a **draft** named "(copy)". The copy
  keeps the original's options, all its variants, add-ons and write-ins,
  photos, SEO, categories, tags and collections. It counts toward your plan's
  product allowance.
- **View on site** opens the product's page on your site in a new tab. It's
  grayed out for draft and archived products, and for products you
  [sell in person only](#sell-in-person-only), because those have no page.
- **Adjust stock** appears when the product tracks inventory.
- **Print labels** appears on physical products, and **License keys** on
  digital ones.
- **Set active**, **Set to draft**, and **Archive** or **Unarchive as draft**
  change the product's status.
- **Delete** asks you to confirm, then removes the product. Past orders keep
  showing it.

### More than 100 combinations {#more-than-100-combinations}

Every value of every option makes more variants: 5 sizes, 5 colors and 6
prints are 150 combinations, more than a product holds. When the options you
type would make more than 100, the editor says how many, under the options,
and what to do:

> These options make 150 combinations, and a product holds at most 100. Keep
> as options only what you stock separately, and move the rest to Add-ons.

Every value you typed stays where it is, and the variants table stays as it
was, so nothing is lost. **Save product** stays off until the options fit.

The rule: **an option is for what you stock separately. Everything else is an
[add-on](#add-ons).** Add-ons don't count toward the 100, combine without a
limit, can be required, and can cost more on some sizes. A few examples:

| Product | Options (variants, with stock) | Add-ons |
| -- | -- | -- |
| A canopy in 5 sizes, 5 frames, walls and printing | **Size**: 5 variants | Frame (required), Walls, Printing |
| A T-shirt in 5 sizes × 5 colors, with 6 prints | **Size** and **Color**: 25 variants | Print (required, 6 choices) |
| A cake in 3 sizes, 8 flavors, with a message | **Size**: 3 variants | Flavor (required), Frosting, a [write-in](#write-ins) for the message |
| A set of pieces made to order, such as jersey, pants and gloves | none: 1 variant | One required size group per piece, write-ins for a name and number |

For a whole product built from choices, see
[A product built from choices](#a-product-built-from-choices).

## Add-ons {#add-ons}

**Add-ons** are choices added to an item that aren't stocked variants: the
frame, walls and printing on a canopy, gift wrap on a box, or a milk in a latte.
Each can be free or add to the price. They're under **Add-ons** in the product
editor on every plan, and editing them takes the same access as editing the
product.

1. Click **New add-on group** and name it (for example "Walls").
2. Set **At least**: 0 makes the group optional, and 1 or more makes it
   required. Set **At most** to the number of choices a customer can pick (1
   for "pick one").
3. Click **Add choice** for each choice, with what it **Adds** to the price.
   Leave it blank for a free choice.
4. Leave **Show on the website** on to offer the group on the product's page.
   Turn it off to offer the group at the [register](pos-and-reservations.md#modifiers)
   only.

A group you add is shown on the website. A group made before add-ons came to
the website (October 2026) stays at the register until you turn **Show on the
website** on, so nothing changes on your live store by itself.

### Price an add-on by size {#price-by-size}

A choice can cost more on one variant than another. A back wall for a 10×20
canopy takes more fabric than one for a 10×10, so it costs more. On a product
with options, click **Price by size** beside the choice. The button is named
after your option, and it says **Price by variant** when the product has
several options. Then enter what the choice adds on each size. A size you leave
blank uses the choice's own price.

### On the product's page {#add-ons-on-the-product-page}

The product's page shows each group that's shown on the website, under the
product's options:

- A group that takes one choice is a drop-down. A group that takes several is a
  set of checkboxes. Each choice shows what it adds on the size picked, like
  **Aluminum frame (+$200.00)**.
- A required group is marked with an asterisk, and **Add to cart** and **Buy
  now** stay off until it's answered. The page says what's missing, like
  "Choose frame for Canopy."
- The price under the name is the size's price plus the add-ons picked, and a
  **Total** line multiplies it by the quantity as the customer chooses.

To have a choice already picked when the page opens, turn on **Picked to
start** beside it in **Add-ons**. Use it for the answer most customers give,
like "Print my name on the back": it starts ticked, and the customer can untick
it. A group that takes one choice can have one picked to start, so turning it on
for one choice turns it off for the others. Write-ins can't be picked to start.

The cart and checkout price the add-ons again from the product, and the order,
the receipt and your order emails name them after the size, like
“10x20 / Aluminum frame, Back wall”. The same canopy with other add-ons is its
own line in the cart. A product that needs a required add-on opens its page
from a product grid's **Add to cart**, so the customer can choose it there.

### Picture cards, combos and a live total {#picture-cards}

A **Product detail** block can show the product's choices as picture cards
instead of drop-downs: one card for each size or style, and one for each add-on.
Each card shows its picture, its name, what it costs, and a short note. Choose
the block in the Besigner and set **Show choices as** to **Picture cards**.

- **A size's card** shows that variant's price, picture and note. Set them in
  the product editor under **Product page** → **Picture cards**: **Choose
  picture** and a **Note** for each variant, like "Fits two tables". The
  gallery also shows the variant's picture when the customer picks it.
- **An add-on's card** shows what it adds, or **No extra charge**. Click
  **Picture & combo** beside the choice in **Add-ons** to choose its picture
  and write its note.
- **A combo** is one choice that is a bundle: a weekend kit with two side
  walls, four weights and a carry bag, at one price. Under **Picture & combo**,
  list what it includes in **Combo: what it includes**, one item per line. Its
  card is marked **Combo**, and **What's included** opens the list.
- A group that takes one choice works like radio buttons, and a required one
  is marked **Choose one**. A group that takes several shows how many it
  takes, and its other cards turn off once that many are picked.
- The **Total** under the cards adds up the size and the add-ons picked, times
  the quantity, as the customer chooses.
- A customer can buy or ask about up to 9,999 of one item, so a bulk order such
  as 250 shirts is one line. For prices that drop at larger amounts, add an
  option such as "How many" with values like "24 to 99" and "100 or more", and
  give each variant its own price.

Three settings on the **Choices** element change how the cards look:

- **Card pictures**: **Fill the frame** (some of the picture may be cut off),
  or **Show the whole picture** on a light tint, for things like a whole
  jersey or a sign.
- **Show prices on cards**: turn it off when every choice costs the same and
  the price shows elsewhere on the page. A choice that costs more still says
  how much.
- **Group by first word**: for choices named like *Nova Black Out* and
  *Strike Sapphire*. A button for each first word (*Nova*, *Strike*) sits
  over the cards of the one picked, and each card is named by the rest
  (*Black Out*). The order still reads the whole name.

To place one step on its own, type its name in **Only this step**, and add one
**Choices** element per step. A step that goes with an earlier choice, such as
a youth size with a *Youth* fit, shows once that choice is picked, even when the
choice is in another **Choices** element.

Picture cards change only how the choices look. The cart and checkout price
them the same way, and **Add to cart** and **Buy now** work as before.

### A free mockup before they buy {#free-mockup}

Let customers ask for a mockup of what they picked, such as their logo on a
canopy, before they pay:

1. Open the product in the product editor and, under **Product page**, turn on
   **Offer a free mockup**.
2. Make a [Request a quote form](quotes-and-proofs.md#a-request-a-quote-form)
   with a name, an email, a **Product and options** field (leave its
   **Product** empty), and a **File upload** field for their artwork.
3. In the Besigner, drop that form into the **Product detail** block on your
   product page. To change the button's words, set **Free mockup button
   label** on the block. It says **Get a free mockup** when you leave it
   empty.

The product's page then shows **Get a free mockup**, which opens the form. Its
**Product and options** field lists what the customer picked, add-ons and
quantity included, and changes as they do. The form can't be sent until every
required choice is picked.

The request lands in your Inbox marked **Quote request**. **Start a quote**
opens the quote editor with a line for the product, its size, its add-ons and
the quantity, priced from your catalog. A product that has no price yet can
still take mockup requests: its page offers the form instead of **Buy now**.
Products with **Offer a free mockup** off don't show the button or the form.

### Write-ins: text the customer types {#write-ins}

A **write-in** is an add-on the customer types instead of picks: the words on
a sign, an engraving on a watch, the message on a cake, or a name and number
printed on a jersey. The answer goes on the cart line, the order, the receipt
and your order emails, like “Engraving: For Sam”.

1. Under **Add-ons** in the product editor, click **New write-in**.
2. Type the **Field name**, such as "Engraving" or "Cake message". The
   product's page and the order use this name.
3. Set **Longest answer**, the most characters it takes (up to 40).
4. Turn on **Numbers only** for a field that takes digits only, such as a
   house number or a race number. On a phone, the number keypad opens.
5. **Adds ($)** is what a filled-in answer adds to the price, such as $10 for
   engraving. Leave it blank for no charge.
6. **Note** is a line under the field, such as "Exactly as it should read".
7. **Required** is on for a new write-in, so the item can't be added to a cart
   until the field is filled in. Turn it off to make the field optional.
   **Show on the website** works as it does for any group.

On the product's page, a write-in is a text field among the other choices,
with drop-downs or with picture cards. It shows how many characters are left
and what's wrong with an answer, such as a letter in a numbers-only field. The
same item with two different answers is two lines in the cart.

At the register, the item's choices ask the same field, so you can type what
the customer tells you. A quote's line asks it too.

### Name the group on the order {#name-the-group-on-the-order}

A choice like "M" or "32" doesn't say what it is on its own. Turn on **Name the
group on the order** on its group, and the order, the receipt and your emails
say “Size: M, Flavor: Lemon” instead of “M, Lemon”.

### A product built from choices {#a-product-built-from-choices}

Any product the customer puts together from choices, with no limit on how they
combine, is one product with add-ons:

1. Keep as options only what you stock separately. A product made to order
   can have no options at all, so it is one variant. Leave its **Inventory**
   blank so it never sells out.
2. Add a group for each choice the customer must make. Set **At least** to 1 so
   it is required, and turn on **Name the group on the order** when its choices
   don't say what they are, like sizes.
3. Add a write-in for each thing the customer types.
4. To charge more for a choice, type what it adds. To make a choice optional,
   set its group's **At least** to 0.
5. In the Besigner, set the **Product detail** block's **Show choices as** to
   **Picture cards** to show each choice as a card with a picture.

Some examples:

- **A custom sign**: options none; required groups **Size** and **Material**;
  write-in **Sign text** (longest answer 40). The order reads “Size: 24×36,
  Material: Aluminum, Sign text: Open 7 days”.
- **An engraved gift**: option **Finish** (each finish is stocked); write-in
  **Engraving** (+$10.00), optional.
- **A team gear set** of jersey, pants and gloves made to order: no options;
  required groups **Jersey size**, **Pant size** and **Glove size**; write-ins
  **Name on jersey** and **Number** (**Numbers only**). The sizes combine any
  way each rider needs.

To set up many products the same way, set up one, then copy its add-ons to
the others through
[import and export](store-import-and-export.md#add-ons-check-in-and-quick-keys).

## Sell in person only {#sell-in-person-only}

Every product sells online and in person unless you say otherwise. To sell a
product **only in person**, open it in the product editor and, under **At the
register** beside **Quick key at the register**, turn off **Sell online**. The
products list marks it **In person only**.

A product that is in person only:

- **still sells in person**: at the register, at the self-service kiosk, in
  the Aglyn POS apps, and on draft orders;
- **has no page on your site**: its `/products/{slug}` address answers "page
  not found", and it is left out of product grids, collections, search, related
  products, wishlists and the sitemap;
- **cannot be bought online**: it can't be added to a cart, a cart that
  already holds it can't check out until the line is removed, and **Buy now**
  refuses it;
- **is in no channel**: it is left out of every [sales channel](./sales-channels.md)
  feed (Google, Meta, TikTok, Pinterest, Snapchat and Microsoft),
  [marketplace](./marketplaces.md) and [delivery app](./delivery-apps.md)
  menu. An [inventory sync](./inventory-and-erp-sync.md) still counts its stock.

Its reviews still show on your site by default. With **Sell online** off, the
editor offers **Reviews on your site**:

- **Show, marked Sold in store** (the default): its reviews appear in your
  store's [reviews across every product](#show-reviews) and count toward the
  average, with the product's name, a **Sold in store** label, and no link,
  since it has no page.
- **Hide**: its reviews appear nowhere on your site, neither in the list nor
  in the average. You still see and moderate them under
  [Review moderation](#review-moderation).

Back-in-stock emails for it wait until it sells online again. Turn **Sell
online** back on and everything above returns, its reviews included. The switch comes with the point
of sale; on a plan without it, a product already set to in person only still
shows the switch so you can put it back online.

## Offer on the kiosk {#offer-on-the-kiosk}

The [self-service kiosk](pos-and-reservations.md#self-service-kiosk) offers
every product it can sell unless you say otherwise. To keep a product off the
kiosk, open it in the product editor and, under **At the register**, turn off
**Offer on the kiosk**. The kiosk leaves it out of its product grid, and a kiosk
cart that still holds it is refused at checkout. The register, the Aglyn POS
apps and your site sell it as before.

For a product with options, **Variants the kiosk offers** lists each variant.
Clear one to keep only that variant off the kiosk, such as a size you serve
only at the counter. Turn **Offer on the kiosk** back on and the product
returns to the kiosk with the variants you left checked.

The choice comes with the point of sale, like the rest of **At the register**.

## Billing modes and subscriptions

Each product's **Billing** setting picks how buyers pay:

- **One-time purchase** (default) — a normal order.
- **Monthly / Yearly subscription** — buyers subscribe instead of buying
  once; the product page prices as `$X/mo` or `$X/yr`, the buy button reads
  **Subscribe**, and an optional **free trial** (in days) can precede the
  first charge. An active subscription is what members-only content checks.
- **Both — buyer chooses** — the product page shows a one-time /
  subscribe toggle (same price either way, at the interval you pick) and
  defaults to one-time. The choice is validated server-side against the
  product: a one-time sale here is a plain order, while the subscribe
  choice creates a recurring subscription exactly like a
  subscription-only product.

Selling subscriptions (including the subscribe side of *Both*) requires a
plan with recurring billing (Pro and up). Subscription
billing applies to the product page's direct checkout — cart checkouts
always charge one-time.

Whether a subscription moves stock follows the product's **Type**. A
**physical** subscription decrements one unit per paid cycle — the first
charge and every renewal each create an order on the **Subscription**
channel and take the box off the shelf, so the stock field stays live and
low-stock alerts apply. A **digital or service** subscription never moves
stock, and the stock field is disabled there; any number already saved is
kept and shown, but it does not cap subscribers and will not change on its
own. A saved `0` still stops new subscribers, so clear it (**Clear stock**
on the notice in the editor) if that is not what you want. On a **Both**
product the stock field stays live, because the one-time sales do
decrement it.

### Your subscribers {#subscriptions-list}

**Products → Subscriptions** lists every subscription on the site, newest
first. Filter it by status: **Active**, **Trial**, **Past due**, **Unpaid**,
**Incomplete** or **Canceled**. Each row shows the customer, the plan, its
price per month or year, the next date that matters (**Renews**, **Trial
ends**, **Ends** for a subscriber who canceled but keeps access until the
period is over, or **Ended**) and what they have paid so far. A test-mode
subscription carries a **Test** chip.

Open a row to see the subscription's invoices: the date each cycle was paid,
the period it covered, the amount, and **View** for Stripe's copy of the
invoice. The **Subscription renewed** notification opens the subscription it
is about.

Above the list:

- **Monthly recurring revenue** — what active and past-due subscriptions
  bring in each month, paid in live mode. A yearly plan counts as a twelfth of
  its price, and tax is left out.
- **Paying subscribers**, **In a free trial** and **Past due** — how many
  live-mode subscriptions are in each state.

Subscribers see the same subscription on their [account page](../../guides/member-accounts.md):
its price, the next date, **Manage** (which opens Stripe's billing page), and
**Billing history** with each paid invoice.

## Write and propose with AI {#ai}

Aglyn AI can write a product's description, search listing and tags from what it says
and shows, write copy for many products or an import at once, propose a first catalog
from a brief, and propose categories and discounts. Every proposal is reviewed before it
is saved. Proposed products are created as drafts at their suggested prices, and
proposed discounts are created switched off. See [Products with AI](../../ai/products-with-ai.md).

## Categories and tags

The **Categories & collections** card, in the products hub's catalog, organizes
your products into categories and collections that storefront pages and filters
use.

**Categories** are hierarchical (each may have a parent) and slugged for
URLs. **Tags** are free-form labels. Both drive storefront filtering and
smart collections.

## Collections

Collections group products for landing pages and storefront blocks:

- **Manual** collections are an ordered, hand-picked list.
- **Smart** collections define rules — match by tag, category, price, name,
  or product type, with *all* or *any* semantics — and membership updates
  automatically as products change. Draft and archived products never
  appear. A smart collection lists every product that matches, however large
  the catalog. Saving or deleting one updates which products it holds right
  away. On a big catalog that can take a few seconds after **Collection
  saved** appears.

On a Product grid scoped to a smart collection, the grid's search box and its
category and tag chips can't be combined with the collection when a rule says a
product's tag or category *is* something, or when the rules are ones a single
query cannot ask: *any* across two or more rules, a tag or category that *is not*, a name, a price
*above* or *is*, or more than one tag or category. Using one of those controls
shows a notice above the grid instead of narrowing it. The type, **In stock**
and price controls still work, and a collection built only from type *is* or *is not*
rules and a price *below* keeps every control. A price *below* rule is a price range, so
that collection's grid is in price order — high to low if that is the sort chosen, low to
high otherwise.

## Product reviews {#product-reviews}

Shoppers rate a product from 1 to 5 and write a review in the **Product
reviews** block on your product page template. Pro plan and above.

### Show reviews on your site {#show-reviews}

The **Product reviews** element, in Besigner's **Commerce** elements, shows
published reviews with the average rating, and the form customers write theirs
in.

1. Open your product page template in Besigner and add **Product reviews**
   below the product details.
2. Leave **Product id** blank, so the block shows whichever product the page
   is showing. Pick a product only to pin the block to that one product.
3. Optionally change its **Heading**, which reads **Reviews** when blank.
4. Publish the site.

To show your store's latest published reviews across every product, on a home
page for example, set **Show** to **Whole store** and choose **Max reviews**
(6 by default, 12 at most). It shows nothing until a review is published. A
review of a product you [sell in person only](#sell-in-person-only) is marked
**Sold in store** and doesn't link anywhere, unless you chose to hide that
product's reviews from your site.

### Review settings {#review-settings}

The **Reviews** card on **Products → Promotions** decides who can review your products
and when customers are asked for a review.

**Who can review.** By default only customers who bought the product can
review it, and their reviews show a **Verified buyer** badge. A customer is
verified when they are signed in to their account on your store with the
email their order went to, or when they open the link in their
review-request email. Typing an email address into the form never verifies
anyone. Everyone else sees "Only customers who bought this can review" and a
**Sign in** link. To accept reviews from anyone, set **Who can review** to
**Anyone** on the **Reviews** card in **Promotions**: verified buyers still
publish right away, and everyone else gives a name and an email (never shown)
and waits for your approval.

**The review-request email.** A set number of days after an order is
fulfilled (7 by default, anywhere from 3 to 30), the buyer gets one email
asking for a review, with a link for each product on the order. Each link
works once, for 60 days, and only for that order, product and buyer. Items
that were refunded are left out, and register sales are never asked. The
email respects unsubscribes and your suppression list. Turn it off or change
the delay on the **Reviews** card, and change its wording under **Emails →
Review request**.

### Review moderation {#review-moderation}

The **Review moderation** card, in the products hub's **Promotions**
section, lists your reviews so you can publish, hide and reply to them.
Each review's actions are in the ⋮ menu on its row:

1. Verified reviews publish as soon as they are written, good or bad.
   You can **Hide** one only for a content reason: spam or advertising,
   abusive or hateful language, not being about the product, or sharing
   private information. The reason is recorded with the review.
2. Reviews from shoppers who are not verified (only when **Who can review**
   is **Anyone**) wait under **Show: Pending**. Select **Approve** to publish
   one, or **Reject** with a reason to keep it off your site.
3. **Reply** adds your answer under a review.

Only published reviews show on your site, with the product's average rating.
Switch **Show** to **Published**, **Hidden**, **Rejected** or **All** to look
back.

## Slugs

Products, categories, and collections each have a host-unique slug used in
storefront URLs (`/products/{slug}`, `/collections/{slug}`). Slugs are
lowercase letters, numbers, and dashes.

## Google Merchant Center feed {#merchant-center-feed}

Your catalog is published as a product feed for Google Merchant Center, and
for Meta, TikTok, Pinterest, Snapchat and Microsoft Shopping too. Each
channel has its own feed address and setup steps on the
**Products → Sales channels** page; see [Sales channels](./sales-channels.md).

## Related

- [Sales channels](./sales-channels.md)
- [Commerce overview](overview.md)
- [SEO](../../building-sites/seo/overview.md) — products emit structured data and join the
  sitemap automatically.
