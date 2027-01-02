---
title: Design Studio
description: Let shoppers put names, numbers, logos and colors on your product before they buy it, from print templates you set up once.
---

# Design Studio

Design Studio lets a shopper design the product they're buying, right on your
product page. They can add a name and number to a jersey, a race number and
sponsor logos to a car wrap, a logo and a color to a canopy tent, or wording to
a banner. Then they add it to the cart, and the design comes with the order.

It's a plugin from the Aglyn marketplace. Install **Design Studio** from
**Marketplace** in the console, then turn it on for the site that sells these
products.

## How it fits together

- A **template** is the printed artwork of one kind of product. It has a
  **view** for each printed piece and **zones** on each view for the shopper
  to fill. A shirt might have a front and a back, a car wrap a left and a right
  side, a canopy a roof and walls.
- The **product** stays your own, with its options, add-ons and prices. A
  template never sets a price. If a second logo costs more, give the product an
  add-on for it, the same way you charge for any other extra.
- The **Design Studio** on the product page is where the shopper designs, made
  of pieces you arrange in the site builder.

## Make a template

1. In the console, open the site and choose **Design Studio**.
2. Choose **New template** and give it a name, like *Team jersey*.
3. Under **Products designed on this template**, pick the products that use
   it.
4. Add a **view** for each printed piece. Set its printed size in inches, and
   the bleed (how far the artwork runs past the trim). Then choose **Add
   artwork** and send the flat print file for that piece: an SVG from your
   designer is best, and a PNG or JPEG works as a guide.
5. Add **zones** on each view, then drag each one to where it prints. Drag
   its corner to size it. With a zone selected, the arrow keys nudge it.
6. Choose **Save**. Turn on **Live on your site** when it's ready for
   shoppers; until then it's a draft only your team sees.

### Kinds of zones

| zone | what the shopper does | settings |
| -- | -- | -- |
| **Text** | types a name or a line | most characters, the fonts allowed, the colors to pick from, and whether they also pick an outline color |
| **Number** | types digits, like a race number | most digits, fonts, colors, outline |
| **Logos** | uploads one or more logos | how many logos the zone takes |
| **Color fill** | picks a color for part of the artwork, like a wrap's base color | the parts of the SVG artwork it colors, and the colors to pick from |
| **Picture or pattern** | uploads one picture that fills the zone | none |

Turn on **The shopper must fill it in** for a zone that can't be left
empty.

Race lettering usually has an outline. On a text or number zone, turn on
**The shopper also picks an outline color**: the shopper then picks the
letters' color and the outline's color, both from the zone's palette, and the
print file draws the outline.

Until the shopper picks, the letters use the first font in **Fonts allowed**,
and the colors under **Letters start as** and **Outline starts as**. A
placeholder name and number therefore already look like your real lettering.

### Pieces that depend on what the shopper chose

A view or a zone can show only for some of the shopper's choices. Set **Show**
to an option or an add-on of the template's products and pick the choices that
show it, for example:

- a canopy's **Back wall** view, shown when *Walls* is *Half* or *Full*;
- a **Sleeve number** zone, shown when the *Sleeves* add-on is chosen;
- a larger roof view for the *10x20* size.

The list shows the options and add-ons of the products you picked, so pick
the products first.

Once **Show** is set, **And only** adds a second condition, and the piece
shows only when both hold. A neck logo, for example, can show when *Design*
is *Nova* or *Surge* **and** *Front number* is *No*, because a front number
takes its place.

### Artwork for each colorway

When one product comes in several designs or colorways, each with its own
artwork, the views and zones stay the same and only the picture changes.
Make the views once, then on each view set **Artwork changes with** to the
option the shopper picks (say *Design*). Each of that option's choices gets
an **Add artwork** button: give each its own file. A choice with no file
shows the view's main artwork. The zones sit in the same place on every
colorway, so lay your artwork out the same way.

A template holds up to 100 artwork files, enough for a dozen colorways of a
jersey's front, back and two sleeves.

### Zones that move with the design

When a logo or number prints in a different spot on some designs, set the
zone's **Its spot** to **Moves with** the option (say *Design*). Then pick a
choice under **Placing it for** and drag the zone where it prints on that
design. Do the same for each design that differs. A choice you don't place
uses the zone's own spot, the one it has with **Its own spot** picked.

### A zone that repeats another's words

A jersey's front number usually repeats the number on the back. Add a
**Number** zone on the front and set **Its words** to **The same as
"Number"**. It prints the same number, font and colors, and the shopper isn't
asked for it twice. Combine it with **Show** (say, when *Front number* is
*Yes*) to make it optional.

### Lettering

On a text or number zone:

- **Print in capitals** prints names in capitals however the shopper types
  them.
- **Letter size (%)** is how tall the letters are, as a share of the zone's
  height. 100% fits most fonts.

Words too wide for their zone are first narrowed, down to the share set
under **Narrow words to** on the **Settings** tab (78% unless you change it),
then made smaller. The letters are centered on how they're drawn, so a font
with tall capitals or drips still sits in the middle of its zone. The
preview, the order picture and the print file all fit and center the words
the same way.

On the **Settings** tab, **Fonts** lists the fonts your zones offer:

- **Shoppers read** is the name shoppers see for the font, such as *Race*
  for a font named *BYD Name Font - Race New*.
- **Words size** and **Numbers size** make a font that draws small at the
  same size fill the zone like the others, for example 132%.
- **Never narrow it** for a script font that looks wrong narrowed: it only
  gets smaller.

Fonts come from your site's theme. Upload your own fonts to the theme first,
then name them here as the theme does.

### Logo files

On a **Logos** zone, turn on **Take SVG files only** when you print logos
as vectors. Shoppers can then only pick SVG files, and they're told when an
SVG holds only a picture inside it rather than real shapes.

### Colors

On the **Colors** tab, make a palette for each set of colors a shopper may
pick from (your ink colors, your vinyl colors), then choose that palette on
each text, number or color zone. A zone with no palette lets the shopper pick
any color.

To offer your colors first and still allow others, turn on **Shoppers may also
pick any other color** under the zone's palette. A round **+** button follows
your swatches and opens a color picker. The cart, the order and the print pack
say it's the shopper's own and give its code, such as *Custom color (#1a7f37)*.

### If you print in CMYK

A screen shows colors that ink can't make, so a bright green a shopper picks may
print duller than they expected. Turn on **We print in CMYK** at the top of the
**Colors** tab, and:

- a color of the shopper's own moves to the closest one your printer can make,
  and the preview shows that color. The shopper sees its CMYK values under the
  picker, with a note that it's shown as it prints;
- the cart, the order and the print pack give every color in CMYK, such as
  *Custom color (C72 M12 Y82 K1)*;
- each color in your palettes gets a **CMYK** field. Type the values your shop
  prints that color with, such as *0, 100, 95, 5*, and the order uses exactly
  those. Leave it empty and the values are worked out from the color.

The values come from a standard profile for coated stock. If your printer gave
you their own CMYK profile (an `.icc` or `.icm` file), choose **Use your own
profile** and pick it. Only the colors worked out from it are kept, not the file.

Two things this doesn't do: it doesn't change the colors in the artwork you
upload, and the print pack's SVG files still hold screen colors, so use the CMYK
values on the order. A screen can only come close to ink on fabric or vinyl, so
print a proof before a large run.

### Names for saved designs

A saved design is called by the template's name with the first words and number
the shopper put on it, such as *Team jersey · RILEY #23*. To choose what goes
in the name, open the **Settings** tab and pick up to six parts, in order, under
**Name saved designs by**: the product's choices (its design or size) and the
template's text, number and color zones. *Design*, *Name* and *Number* give
*Strike Shadow · SAMPEY #24*. The shopper can rename a design in **My
Designs**, and your order shows the name they gave it.

### Logo rights

On the **Settings** tab, **Ask shoppers to confirm they may use the logos they
upload** is on unless you turn it off. While it's on, a shopper who adds a
logo must confirm before they can buy.

## Put the studio on the product page

1. Open the product's page in the site builder. It needs a **Product**
   element, the one that shows the product and its Add to cart button. If
   the page shows the product with a single **Product detail** element
   instead, select it, open its **⋮** menu and choose **Convert to
   elements**: it becomes a Product with each piece inside, and nothing on
   the page changes.
2. From the elements list, drag **Design Studio** inside the Product. It drops
   in with every piece already inside it, ready to rearrange. Or start from a
   ready-made layout (search the elements list for *Design Studio*):
   - **Design Studio: side by side**: the picture on one side and the fields
     on the other, stacked on a phone.
   - **Design Studio: one column**: the picture first, then the fields and
     buttons. Made for phones and narrow sections.
   - **Product designer with Add to cart**: a whole Product with the studio
     side by side, its name, price, choices and Add to cart. Drop it on an
     empty product page.
   - **Design buttons: Undo, Start over, Save**: the three buttons in one row.
   - **Every side, with All and side buttons**: side buttons with **All**
     first, over the front and back side by side. Add a **Design Side** for
     each other side, such as the sleeves.

   Layouts are built from the site's own Grid, Stack and Text elements, so
   your theme styles them and you can change any part.

| piece | what it does |
| -- | -- |
| **Design View Switcher** | a button for each side the shopper can design (front and back, left and right, roof and walls). Type a word under **All button**, such as *All*, to add a first button that shows every Design Side at once |
| **Design Preview** | the design as the shopper builds it, on the side in front. Name a side under **Always show this side** to pin it there: put four previews side by side, named *Front*, *Back*, *Left sleeve* and *Right sleeve*, to show the whole kit at once. Turn on **Sample words at full strength?** to show the template's sample words (such as *YOURNAME* and *123*) in their own lettering before the shopper types, with no box where a logo can go |
| **Design Side** | holds one side (its preview, its name, a note) so they show and hide together. Type the side under **Side**. A preview inside it shows that side. With **Follow the side buttons?** on, it shows only while the View Switcher is on *All* or on this side. With **Click to open this side?** on, clicking the side while *All* shows opens it on its own |
| **Design Fields** | where the shopper types, picks colors and adds logos. Set **Show** to *Every side* to list every field at once, or name one field under **Just this field** to place it on its own |
| **Logo Rights** | the box the shopper ticks to confirm they may use their logos. It appears once they add one |
| **Design Checklist** | what's still missing before they can buy. It hides once the design is ready |
| **Undo** | takes back the shopper's last change: a word they typed, a color, a logo. Press it again to go further back |
| **Start Over** | clears the design so the shopper can begin again. It asks first, and Undo brings the design back if they change their mind. Turn off **Ask first?** to clear at once |
| **Save Design** | keeps the design to come back to: in the shopper's account when they're signed in to your site, on their device when they're not. Once a saved design is changed, the button reads *Save changes* and *Unsaved changes* shows under it. Pick your **Sign-in page** to offer signing in under the button |
| **My Designs** | the designs the shopper saved for this product. They can open one, or give it a name of their own unless you turn off **Shoppers can rename?**, or delete it, after a question, unless you turn off **Shoppers can delete?** Set **How many to list** to keep the list short. It also works on your account page, where it lists every design they saved: see [My Designs on the account page](#my-designs-on-the-account-page) |
| **Design Summary** | the design in words, as the order will show it |

Every piece is its own element: move it, style it, or delete the ones you
don't want. Each one must sit inside the Design Studio, except **My Designs**,
which also works on any other page. Select a piece to
change its words in the settings panel: the button labels (Undo, Start over,
Save), the Start Over question and its answers, the checklist and summary
headings, and each button's style (filled, outlined or text) and size. The
colors and fonts come from your theme.

To show every side at once, the way many custom-kit shops do: add a **View
Switcher** with **All button** set to *All*, then a **Design Side** for each
side (*Front*, *Back*, *Right sleeve*, *Left sleeve*), each holding a Design
Preview and a Text element with the side's name. *All* shows them all; a
side's button shows just that one. In the template, type sample words in
each name or number zone's **Shown until the shopper types** (*YOURNAME*,
*123*), and turn on **Sample words at full strength?** on each preview, so
every side looks finished from the start.

To pick a design the same way, set the Product's **Choices** element to
**Show the whole picture**, turn off **Show prices on cards**, and turn on
**Group by first word** for designs named like *Nova Black Out* and *Strike
Sapphire*. See [Picture cards](./catalog.md#picture-cards).

Want your own buttons, say big arrows on each side of the preview? Add a
button, open its **Interactions**, and pick *When clicked → Run an element's
command* with the Design Studio as the target. It offers **Show the next
side**, **Show the previous side**, **Save the design**, **Undo the last
change** and **Start the design over**. See
[Run an element's command](../../building-sites/besigner/interactions-and-custom-html.md#element-command-step).

3. Publish the page.

When the shopper presses **Add to cart** or **Buy now**, the design is saved
and put on that cart line, with a picture of it. If something required is
still empty, the button tells them what to fill in first. The price is the
product's own, with the options and add-ons they chose.

Pressing **Add to cart** shows *Added*, and the button goes back to **Add to
cart** as soon as the shopper changes the design, a choice or the quantity.
Changing a design that's already in the cart makes a new one: each line keeps
the design it was added with, so a team can be ordered one player at a time.

### Saved designs that change

A saved design changes only when the shopper says so. While they have one open
and have changed it, the button reads **Save changes** and *Unsaved changes*
shows under it and beside the design in **My Designs**. You can reword both on
**Save Design**. A design already in a cart or on an order never changes: saving
makes a new one.

### Designs that follow the shopper

- **Signed in to your site**, a shopper's designs are saved to their account
  and wait for them on any phone or computer they sign in on. Designs they
  saved on this device before signing in join the account.
- **Not signed in**, designs stay on the device they were made on. To offer
  signing in, select **Save Design** and pick your **Sign-in page**. The design
  they're working on is kept while they sign in.
- **Unfinished designs** are kept too when **Keep unfinished designs?** is on
  for the Design Studio element: one for each product, saved as the shopper
  works and put back when they return. It clears once they save the design, add
  it to the cart or start over. New layouts come with it on; on a page you built
  earlier, turn it on in the Design Studio's settings.

### My Designs on the account page

Give shoppers one place for everything they've designed:

1. Open your account page in the Besigner, the one with the **Customer
   account** element.
2. Add **My Designs** under it. No Design Studio is needed around it.
3. Publish.

It lists every design the shopper saved, for every product, each with its
picture and the product it's for. They can rename one there. **Open** takes them
to the page they made it on, with the design in the studio. If you've moved your
studio to another page, pick that page under **Open designs on**. A design saved
before this list existed shows **Open** once that page is picked, or once the
shopper saves it again. A signed-in shopper with nothing saved reads *No saved
designs yet*, which you can reword.

On the product page, keep the list short: set **How many to list** to 3, say, and
pick your account page under **Page with every design**. The **See all my designs**
button goes there. With no page picked, it shows the rest in place.

Removing a customer's site account also deletes the designs saved to it, except
one that's on an order. To set up accounts, see
[Member accounts](../../guides/member-accounts.md).

### When a shopper deletes a design

**Delete** in My Designs asks first, then deletes the design and the logos in it.
One that's in a cart or on an order only leaves the shopper's list, so the order
keeps its design and its print pack.

On a phone, the pieces stack in the order you placed them. Put the preview
first so shoppers see their changes as they type.

## Orders and the print pack

In the console, open the order. Under the product's line you'll find the
design's picture and its summary (*Name on the back: RILEY*), and two buttons:

- **Open design** shows it as the customer made it, and whether they confirmed
  the rights to their logos.
- **Download print pack** saves a ZIP for your print shop:
  - `print/`: an SVG of each printed piece at its real size in inches, bleed
    included. Names and numbers stay as live text, and SVG logos stay as
    vector art.
  - `preview/`: a picture of each piece, as the customer saw it.
  - `customer-files/`: the logos and pictures the customer sent, untouched.
  - `fonts/`: the font files used, when they're Google fonts. Install them
    before you open the SVGs. For a font you uploaded to your theme, use your
    own copy.

Once a design is ordered it's locked: the customer can't change what you're
printing. If they open it again from My Designs, they get a copy to change.

## The designs shoppers saved

In the console, open **Design Studio** and choose the **Saved designs** tab. It
lists every design a shopper saved or added to a cart, newest first, marked
*Added to a cart* or *Ordered*. Find one by its name, its product or the words on
it. Then:

- **Open** shows it as the shopper made it, with the print pack to download;
- **Delete** removes it, with the shopper's logos, from their saved designs too.
  This can't be undone. One on an order has no Delete, because the order needs it.

## Files shoppers send

- An SVG is checked before it's kept, and anything that could run in a browser
  is taken out of it.
- If an SVG turns out to be a picture wrapped in an SVG file, the shopper is
  told it will print like a picture, and asked for the original vector logo.
- A picture too small for the spot it fills is flagged with how sharp it will
  print, so the shopper can send a larger one.
- Designs and their files are private to the shopper and your team. Each
  design has a random address that nobody can guess.
