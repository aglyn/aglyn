---
sidebar_position: 4.7
title: Connect Tapstitch and other WooCommerce apps
description: Link your Aglyn store to Tapstitch, or another app that connects stores through WooCommerce, so its products publish into your store and your paid orders go to it to make and ship, with tracking emailed to your customer.
---

# Connect Tapstitch and other WooCommerce apps

Some apps, like the print-on-demand service **Tapstitch**, only connect to
stores through their **WooCommerce** option. Your Aglyn store answers that
option itself, so you can pick WooCommerce in the app, give it your store's
address, and approve it in Aglyn. Nothing to install, and no keys to copy.

Once linked, the app can:

- **publish products** into your store, with their options, prices, SKUs and
  pictures;
- **see your paid orders** that are waiting to ship, so it can make and send
  them;
- **mark orders shipped** with a tracking number, which emails your customer
  the shipped email with the tracking link, as when you ship an order yourself.

## Before you start

- Your workspace needs **selling** turned on, and the site needs a store.
- You need to be in the workspace with the **Manage API keys** permission
  (workspace owners and admins have it). The link acts for you, so it stops
  working if you leave the workspace or lose that permission.
- Know your store's address: your own domain if you connected one, otherwise
  `yourstore.aglyn.app`. Use the address shoppers use.

## Connect Tapstitch {#connect}

1. In Tapstitch, open **Stores** and choose to connect a **WooCommerce** store.
2. Enter your store's address, starting with `https://`, and continue.
3. Tapstitch sends you to your store's approval page in Aglyn. Sign in if
   you're asked to, with the account that manages the workspace.
4. Check the page:
   - **The store's key will be sent to** is the website that will receive
     access. For Tapstitch it is a Tapstitch address.
   - **Store** is the store you're linking.
   - **The app will be able to** lists what it can do.
5. Select **Allow**. Aglyn sends you back to Tapstitch, which shows the store
   as connected.

If you choose **Cancel**, nothing is connected and you go back to the app.

Other apps that offer a WooCommerce connection work the same way: choose
WooCommerce, enter your store's address, then approve in Aglyn.

## Products {#products}

When you publish a product from the app, it appears in **Products** with its
title, description, pictures, options (such as size and color), prices and
SKUs. Each combination of options becomes a variant, as when you add a product
yourself. You can change the product in Aglyn afterwards; the app may update it
again when you publish from the app.

A product can have up to three options with up to 25 values each, the same as
any Aglyn product. An app that sends more is told the product can't be saved.

## Orders {#orders}

The app sees your orders, such as the paid ones still to ship, with what was
bought (matched by SKU), the shipping address, and the buyer's name, email and
phone. How the app decides which orders to make, and when it charges you for
them, is set in the app. In Tapstitch, orders wait for you to submit them unless
you turn on automatic submission.

When the app ships an order and adds tracking, Aglyn records the shipment on the
order, marks it **Fulfilled**, and emails your customer the tracking link.

## See and disconnect apps {#disconnect}

Linked apps appear on the site's **Setup → Integrations** page, in the
**Connected store apps** card, with when each was connected and last used.
Select **Disconnect** to end a link at once: the app can no longer read or
change your store. To link it again, connect it from the app again.

They're also listed with your workspace's other connected apps under
**Settings → API keys**.

## Good to know {#good-to-know}

- The app reaches only the one store you approved, not the rest of your
  workspace.
- Every call an app makes is recorded for 30 days, so Aglyn support can see
  what it asked for if something doesn't sync.
- Apps that ask to be told about orders are told as soon as an order is paid,
  shipped, cancelled or refunded, the way a WooCommerce store tells them.
  Apps that check for orders on their own schedule see the same changes there.
- Your store doesn't become a WordPress site. Only the parts these apps use are
  answered.

## Related

- [Print on demand (Printful and Printify)](./print-on-demand.md)
- [Orders and returns](./orders-and-returns.md)
