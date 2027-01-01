# Marketplace listing: Design Studio

The listing's content, kept here so it changes with the plugin. Set it in the console's listing editor (Marketplace, My listings, Design Studio).

- **Name:** Design Studio
- **Description:** Your customers design what you print, right on the product page: names, numbers, logos and colors on your own templates, with a live preview. Every order arrives with print-ready files.
- **Categories:** commerce, design
- **License:** Apache-2.0
- **Repository:** https://github.com/aglyn/aglyn/tree/main/libs/plugins/design-studio
- **Logo:** `design-studio-icon.png` (512 × 512)
- **Screenshots**, in this order (1600 × 1000 JPEG): `design-studio-c1.jpg` (hero), `c2` (product page), `c3` (every side), `c4` (big format, print pack), `c5` (phones)

The pictures are in the Aglyn org's media library, folder "Marketplace listings". They are real screenshots of the studio on a test store, framed on the brand gradient.

## README

# Design Studio

Let your customers design what you print, right on your product page. They add their name, number, logos and colors to your own templates, see every side change as they go, and put it in the cart. The order arrives with everything your team needs to print it.

Built for custom apparel, team jerseys, race canopies and tents, banners and signs, vehicle wraps, and anything else you print to order.

Published by Aglyn and signed by Aglyn staff, so its elements run in the page itself and render on the server with the rest of the page.

## Why stores use it

- **More orders, fewer emails.** Shoppers design it themselves instead of sending a back-and-forth of mockups.
- **Nobody loses their work.** Shoppers signed in to your site find their designs on any device, and an unfinished one is waiting when they come back.
- **Teams order in one go.** Change the name and number and add it again: every design keeps its own line in the cart.
- **Mistakes are easy to fix.** Undo takes back the last change and Start over clears the design, so nobody gives up halfway.
- **Fewer reprints.** Required fields are checked before checkout, logos that are too low resolution for the print size get a warning, and shoppers confirm they have the rights to every logo they add.
- **Prices you control.** The studio never sets a price. Sizes, add-ons and extras come from your store, so a back print or a second logo is just another add-on.
- **Lettering that prints the way it previews.** Names fit their spot the way a print shop sets them: narrowed first, then made smaller, centered on the letters themselves. Each font can be sized to match the others, and names can print in capitals.
- **Colors your printer can print.** Turn on CMYK and a color a shopper picks moves to the closest one ink can make, by a standard profile or your printer's own. The order gives every color's CMYK values, or the ones you typed for your swatches.
- **Print-ready from the first order.** Every view has its real size in inches and its bleed. Each order comes with a print pack: SVG artwork, the fonts it uses and a preview picture.

## How it works

1. **Make a template** in the console under **Design Studio**. Add a view for each printed piece (a shirt's front and back, a canopy's valance and walls), upload its artwork, and draw zones where text, numbers, logos and colors go.
2. **Link it to products.** One template can serve many products. Views and zones can follow a size or an add-on, so a 10x20 canopy shows its extra wall only when it's chosen. A zone can also move with the design picked, or repeat another zone's words, like a front number that matches the back.
3. **Add the studio to your product page** in the Besigner. Every piece (the preview, the side switcher, the fields, the checklist) is its own element, so you lay it out the way your store looks.
4. **Fill the order.** The design shows on the order line in the console. Open it to see every side, and download the print pack.

## What's in it

Site elements, all in the plugin's namespace `aglyn.design-studio`:

- **Design Studio**: the container that ties a product to its template. Everything below sits inside one, inside the store's Product element; My Designs also works on its own.
- **Design Preview**: the live picture of the current side.
- **Design View Switcher**: front, back, sleeves, walls; one button per view, with an optional All button.
- **Design Side**: one side with its preview and name, shown with All or its own button, and opened by clicking it.
- **Design Fields**: the text, number, logo and color inputs for the current side.
- **Logo Rights**: the shopper confirms they may use the logos they added.
- **Design Checklist**: what's still missing before the design can go in the cart.
- **Design Summary**: a short list of everything chosen.
- **Undo**: takes back the shopper's last change, one step at a time.
- **Start Over**: clears the design after asking; Undo brings it back.
- **Save Design**: keeps a design in the shopper's account, or on their device when they aren't signed in, and can offer the sign-in. It says when a saved design has changes that aren't saved.
- **My Designs**: the shopper's saved designs, each with a picture and a name they can change, and each theirs to delete. Beside the studio it lists that product's; on the account page it lists them all, and each opens where it was made.

Ready-made layouts: side by side, one column for phones, a whole product designer with Add to cart, every side at once with All and side buttons, and a row of Undo, Start over and Save. Sample words such as YOURNAME and 123 can show at full strength, so every side looks finished from the start. They are built from the site's own Grid, Stack and Text elements, so the theme styles them and every part can be changed.

Every label, heading and question can be reworded in the settings panel, and every button's style and size picked there; colors and fonts come from the theme.

Interactions: the studio offers "Show the next side", "Show the previous side", "Save the design", "Undo the last change" and "Start the design over" as element commands, for your own buttons.

In the console: the **Design Studio** page (templates, views, zones, color palettes), the designs your shoppers saved, and the design on each order line.

## Data

- **Reads:** the site's published templates and the product the page shows, with its prices, sizes and add-ons, from the store.
- **Stores:** templates and designs on the site, in the site's private plugin storage. A design belongs to the shopper's site account when they are signed in, and is deleted with it. Otherwise it belongs to their browser through a random key kept there; only a hash of it is stored. Once ordered, a design is locked. Uploaded artwork and logos are private files of the site, shown only to the shopper who added them and to the site's team.
- **Checks:** every SVG is cleaned before it is stored, and an SVG that only wraps a photo is flagged.
- **Sends:** nothing, apart from loading the fonts your templates use from Google Fonts.

## Need help?

Read the [Design Studio guide](https://docs.aglyn.com/commerce-and-bookings/commerce/design-studio): setting up templates, adding the studio to a product page, and printing an order.
