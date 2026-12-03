---
slug: /guides/printable-setup-guides/move-a-domain-from-shopify-to-aglyn
sidebar_position: 5
title: "Transfer a domain from Shopify to Aglyn"
sidebar_label: "Shopify domain (transfer)"
description: "Transfer a Shopify-bought domain into your Aglyn workspace: get the transfer code, move it, re-add email records, then close Shopify. With a printable PDF."
keywords:
  - "transfer Shopify domain"
  - "Shopify domain transfer code"
  - "move domain from Shopify"
  - "cancel Shopify keep domain"
  - "domain transfer Aglyn"
image: /img/guides/og/move-a-domain-from-shopify-to-aglyn.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="move-domain-from-shopify" steps={[{"name": "In Shopify: get the transfer code", "anchor": "step-1"}, {"name": "In Aglyn: transfer it in", "anchor": "step-2"}, {"name": "When it arrives: bring its DNS to Aglyn", "anchor": "step-3"}, {"name": "Then close Shopify", "anchor": "step-4"}]} />

Bought your domain through Shopify? Move it, and its yearly bill, to your Aglyn workspace. It renews with your Aglyn plan, and you manage its records, email included, in the same place as your site. Then you can close Shopify.

<PdfGuideDownload guide="move-domain-from-shopify" />

## At a glance

1. In Shopify: get the transfer code
2. In Aglyn: transfer it in
3. When it arrives: bring its DNS to Aglyn
4. Then close Shopify

## Before you start

- **Your domain already shows your Aglyn site.** If it doesn’t yet, follow [Connect a Shopify domain to Aglyn](/guides/printable-setup-guides/connect-a-domain-bought-through-shopify) first, so your site is live the whole time.
- **Your Shopify login** as the store owner. Only the owner can move a domain to another provider.
- **Your Aglyn login**, as the workspace owner or an admin, and a card on your Aglyn plan.
- **About 15 minutes**, then up to about a week while the transfer completes.

### Can’t move it yet?

A domain can’t move for 60 days after it was bought, transferred in, or had its contact details changed. Until then, keep it pointed at Aglyn, with **Auto-renew this domain every year** on in Shopify, and keep your Shopify account open.

### Why it moves before Shopify closes

Shopify’s help center says that when a store is deactivated, its domains are disconnected from it, and that domains on inactive accounts don’t auto-renew. A domain that doesn’t renew expires, and you could lose it.

Wherever you see **yourbusiness.com**, use your own domain.

<p className="guide-part">Move it to Aglyn</p>

## Move your domain and its bill to Aglyn

### Step 1: In Shopify: get the transfer code {#step-1}

1. Write down every record on the domain’s DNS screen, especially your email records (MX and TXT), so you can add them again in Aglyn.
2. Go to **Settings › Domains**, click your domain, then **Domain settings › Transfer to another provider**, and click **Confirm**.
3. Copy the **authorization code** Shopify shows on your domain’s page. You paste it into Aglyn in the next step.

### Step 2: In Aglyn: transfer it in {#step-2}

1. Open your workspace’s **Domains** page and click **Transfer a domain in**.
2. Type your domain and click **Check price**. You pay one year at the renewal price, because a transfer adds a year to the domain.
3. Paste Shopify’s authorization code into the **transfer code** box (same thing, different name), fill in who the domain is registered to, tick the registration terms, and click **Transfer**.

It takes up to about 5 to 7 days, and Shopify may email you to approve it. The row reads **Moving here**, your site and email keep working meanwhile, and we email you when it arrives. If it doesn’t complete, the charge is refunded.

### Step 3: When it arrives: bring its DNS to Aglyn {#step-3}

1. Open the domain on the **Domains** page. If its site reads **Not connected**, click **Connect to a site** and pick your site.
2. Click **Use Aglyn’s nameservers** and confirm. Your site’s records are set for you and show **Managed by Aglyn**.
3. Under **DNS records**, click **Add record** for each email record you wrote down. Setting up Google Workspace or another email service? Add the records it gives you the same way: TXT for verification, SPF, DKIM and DMARC, and MX with its priority.
4. Changes can take up to 48 hours to reach everyone.

### Step 4: Then close Shopify {#step-4}

Once the domain shows in Aglyn, go to **Settings › Plan** in Shopify and click **Cancel plan**. Use email forwarding through Shopify? Ask Shopify Support how it’s affected before you move the domain.

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="move-domain-from-shopify" />

## Related

- [Manage your domains](../../../building-sites/custom-domains/manage-domains.md)
- [Switch from Shopify](../../switching-to-aglyn/switch-from-shopify.md)
- [Connect a Shopify domain to Aglyn](/guides/printable-setup-guides/connect-a-domain-bought-through-shopify)
- [All printable setup guides](/guides/printable-setup-guides)
