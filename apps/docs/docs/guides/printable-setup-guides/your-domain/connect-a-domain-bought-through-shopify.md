---
slug: /guides/printable-setup-guides/connect-a-domain-bought-through-shopify
sidebar_position: 4
title: "Connect a Shopify domain to Aglyn"
sidebar_label: "Shopify domain (connect)"
description: "Moving off Shopify with a Shopify domain? Point it at Aglyn while your store is open, then keep it renewing. Step by step, with a free printable PDF guide."
keywords:
  - "connect Shopify domain"
  - "Shopify DNS settings"
  - "leave Shopify keep domain"
  - "Shopify domain to another website"
  - "Shopify domain Aglyn"
image: /img/guides/og/connect-a-domain-bought-through-shopify.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="connect-domain-shopify" steps={[{"name": "Open your domain’s DNS settings", "anchor": "step-1"}, {"name": "Point the A record at Aglyn", "anchor": "step-2"}, {"name": "Change the www record", "anchor": "step-3"}, {"name": "Verify & connect", "anchor": "verify-and-connect"}, {"name": "Wait for “live”", "anchor": "step-5"}, {"name": "Open your domain", "anchor": "step-6"}]} />

Moving your store from Shopify to Aglyn, with a domain you bought in Shopify? Point it at your Aglyn site first, while your Shopify store is still open. About 15 minutes: two records in Shopify, then one click in Aglyn. The domain stays registered with Shopify. To move it and its yearly bill to Aglyn as well, see the guide **Move a domain from Shopify to Aglyn**.

<PdfGuideDownload guide="connect-domain-shopify" />

## At a glance

1. In Shopify: open your domain’s DNS settings
2. In Shopify: point the A record at Aglyn
3. In Shopify: point the www record at Aglyn
4. In Aglyn: Verify & connect
5. Wait for “live”
6. Check that it worked

## What changes and what stays the same

### What changes

- Visitors to your domain see your Aglyn site.
- Both addresses work: with and without www. The one you connect is your main address, and the other forwards to it.
- Your site’s preview address, ending in `.aglyn.app`, forwards to your domain.

### What stays the same

- You own the domain. It stays registered with Shopify until you choose to move it.
- Your email records aren’t touched. You change only the two website records.
- Your Shopify store keeps running until you close it, so nothing goes dark while you switch.

## What you’ll need

- **About 15 minutes at a computer.** Shopify’s DNS screen is much easier on a full-size screen than on a phone.
- **Your Shopify login** as the store owner. Only the owner can move a domain to another provider later.
- **Your Aglyn site, ready to go.** Your domain shows it as soon as step 4 is done.
- **Your Aglyn login.** On Site Care, you can skip Part 2 and we’ll do it (see [Verify & connect](#verify-and-connect)).

Wherever you see **yourbusiness.com**, use your own domain.

<p className="guide-part">Part 1 · In Shopify</p>

## Point the main address at Aglyn

:::tip[Keep Shopify open for now]

Don’t cancel your Shopify plan yet. You need your Shopify admin to change these records, and later to move the domain. The domain is tied to your Shopify account: before you ever close Shopify, move it first, with the guide **Move a domain from Shopify to Aglyn**.

:::

### Step 1: Open your domain’s DNS settings {#step-1}

1. In your Shopify admin, go to **Settings › Domains**.
2. Click your domain.
3. In the **DNS settings** section, click **Manage**.

You’ll see your domain’s records, with a **Points to** column. The **A** record and the **CNAME** record named **www** point at your Shopify store today.

### Step 2: Point the A record at Aglyn {#step-2}

Find the **A** record for your domain itself. Click **Actions › Edit**, change its value to the address below, and click **Confirm**.

**The address without www (`yourbusiness.com`)**

| Type | Name | Points to |
| --- | --- | --- |
| `A` | `@` | `216.198.79.1` |

Shopify doesn’t let you delete this A record, so you edit it in place. Shopify warns that changing it disconnects the domain from your Shopify store. That’s the point: from here on, it goes to Aglyn.

:::tip[Is there an AAAA record too?]

An **AAAA** record also points the domain at Shopify, for visitors on newer (IPv6) networks. Remove it with **Actions**, so everyone reaches Aglyn. If Shopify won’t remove it, email us at [support@aglyn.com](mailto:support@aglyn.com) before you go on.

:::

:::tip[Pick a quiet time]

From step 2 until step 4 is done, your domain may show no website. Doing Part 2 right after Part 1 keeps that to a few minutes. An evening or a weekend morning is a good time.

:::

## Point the www address at Aglyn

### Step 3: Change the www record {#step-3}

On the same screen, find the **CNAME** record named **www**. It points at Shopify today. Click **Actions › Edit**, change its value to the address below, and click **Confirm**.

**The www address (`www.yourbusiness.com`)**

| Type | Name | Points to |
| --- | --- | --- |
| `CNAME` | `www` | `sites.aglyn.app` |

Enter each value just as shown, with no **https://**, no slashes and no spaces. The **@** means “the domain itself”.

:::warning[Leave your email records alone]

Your email runs through the other records on this screen. Don’t delete or change any of these:

- **Keep:** Every **MX** record. They deliver your email.
- **Keep:** Every **TXT** record, including the one starting **v=spf1** and any verification records.
- **Keep:** Any **CNAME** named **autodiscover**, and any other record your email uses. When in doubt, leave it.
- **Keep:** Don’t click **Reset DNS settings**. It puts the Shopify records back and deletes other records you’ve added.

:::

### When you’re done, your website records should read

| Type | Name | Points to |
| --- | --- | --- |
| A | @ | 216.198.79.1 |
| CNAME | www | sites.aglyn.app |

And nothing else for the domain itself or for www still points at Shopify. Your email records are still there. Shopify says DNS changes can take up to 24 hours, though they’re usually much quicker. That’s everything in Shopify for now. Move straight on to Aglyn.

<p className="guide-part">Part 2 · In Aglyn</p>

## Connect it to your site

### Step 4: Verify & connect {#verify-and-connect}

1. Sign in at `app.aglyn.com` and open your site.
2. Click **Admin** in the tabs along the top, then **Custom Domain** on the left.
3. In the **Custom domain** card, type your main address in the **Domain** box and click **Verify & connect**. Use the one your Shopify store showed in the address bar, with or without www, so your search rankings carry over.

![The Custom domain card in Aglyn with a domain typed in the Domain box, beside the Verify and connect button](/img/guides/domain-card-bare.png)

*The Custom domain card, with a domain typed in. The records it lists update to your domain as you type. It lists an ALIAS row too: that’s the alternative to the A record, so you need one or the other, not both. You set the A record in Shopify.*

:::tip[On Site Care?]

Once your two records are saved, you can email **[support@aglyn.com](mailto:support@aglyn.com)** and we’ll connect it for you. Doing it yourself? If Aglyn says it can’t see the records yet, wait 15 minutes and try again. Nothing is saved until it works.

:::

### Step 5: Wait for “live” {#step-5}

A label next to your domain shows where things stand. Click **Check status** to refresh it.

- <span className="guide-chip guide-chip--wait">yourbusiness.com — issuing certificate</span> The padlock (https) is being set up. This usually takes a few minutes.
- <span className="guide-chip guide-chip--live">yourbusiness.com — live</span> Done. Open your domain in a private window to see your site.
- <span className="guide-chip guide-chip--bad">yourbusiness.com — DNS not pointing here</span> Shopify isn’t sending your address to Aglyn yet. Check your records against steps 2 and 3.

<p className="guide-part">After it’s live</p>

## Check that it worked

### Step 6: Open your domain {#step-6}

- Your domain opens your Aglyn site, with the padlock in the address bar.
- The other address, with or without www, forwards to it.
- Your `.aglyn.app` preview address forwards to your domain.
- Send yourself a test email at your domain’s address. It arrives as usual.

:::tip[Your domain now shows Aglyn, and it’s still registered with Shopify]

Your site is fully switched over. The domain itself, and its yearly renewal, stay in your Shopify account. In Shopify, turn on **Auto-renew this domain every year** under the domain’s **Renewal** section, and keep your Shopify account open while the domain is there.

:::

:::warning[Closing Shopify? Move the domain first]

Shopify’s help center says that when a store is deactivated, its domains are disconnected from it, and that domains on inactive accounts don’t auto-renew. A domain that doesn’t renew expires, and you could lose it. To move it and its bill to Aglyn, follow [Transfer a domain from Shopify to Aglyn](/guides/printable-setup-guides/move-a-domain-from-shopify-to-aglyn).

:::

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="connect-domain-shopify" />

## Related

- [Switch from Shopify](../../switching-to-aglyn/switch-from-shopify.md)
- [Move a domain from Shopify to Aglyn](/guides/printable-setup-guides/move-a-domain-from-shopify-to-aglyn)
- [Connect a domain (full reference)](../../../building-sites/custom-domains/connect-a-domain.md)
- [All printable setup guides](/guides/printable-setup-guides)
