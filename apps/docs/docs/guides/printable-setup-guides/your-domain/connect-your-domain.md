---
slug: /guides/printable-setup-guides/connect-your-domain
sidebar_position: 1
title: "How to connect your domain to Aglyn"
sidebar_label: "Connect your domain (any registrar)"
description: "Point a domain from any registrar at your Aglyn site: add two DNS records, verify and go live in about 15 minutes. Step by step, with a free printable PDF."
keywords:
  - "connect domain to Aglyn"
  - "custom domain DNS records"
  - "point domain to website"
  - "A record and CNAME setup"
  - "connect domain printable guide"
image: /img/guides/og/connect-your-domain.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="connect-domain" steps={[{"name": "Open your DNS records", "anchor": "step-1"}, {"name": "Set the two website records", "anchor": "step-2"}, {"name": "Verify & connect", "anchor": "verify-and-connect"}, {"name": "Wait for “live”", "anchor": "step-4"}, {"name": "Open your domain", "anchor": "step-5"}]} />

Point your web address at your Aglyn site. About 15 minutes: two website records where your domain’s DNS is managed, then one click in Aglyn. Your domain stays where it’s registered, and your email isn’t touched.

<PdfGuideDownload guide="connect-domain" />

## At a glance

1. At your DNS provider: open your DNS records
2. At your DNS provider: set the two website records
3. In Aglyn: Verify & connect
4. Wait for “live”, then check it worked

## What changes and what stays the same

### What changes

- Visitors to your domain see your Aglyn site.
- Both addresses work: with and without www. The one you connect is your main address, and the other forwards to it.
- Your site’s preview address, ending in `.aglyn.app`, forwards to your domain.

### What stays the same

- You own the domain, and it stays registered where it is.
- Your email keeps working, because you change only the two website records.
- Nothing about your registrar account or your email account changes.

## What you’ll need

- **About 15 minutes at a computer.** DNS screens are much easier on a full-size screen.
- **Your login where your domain’s DNS is managed**, usually the company you bought the domain from, such as GoDaddy, Namecheap or Squarespace.
- **Your Aglyn login.** On Site Care, you can skip Part 2 and we’ll do it (see [Verify & connect](#verify-and-connect)).

<p className="guide-part">Part 1 · At your DNS provider</p>

## Set the two website records

:::tip[Pick a quiet time]

From step 2 until step 3 is done, your address may show no website. Doing Part 2 right after Part 1 keeps that to a few minutes.

:::

### Step 1: Open your DNS records {#step-1}

Sign in where your domain’s DNS is managed and open its DNS settings: the list of records with a **Type**, a **Name** (or Host) and a **Value** (or Data, Points to). **At GoDaddy, for example:** open your **Domain Portfolio**, click your domain, then the **DNS** tab.

### Step 2: Set the two website records {#step-2}

Most domains already have an **A** record named **@** and a record named **www**, pointing at your old website. Edit those two so they match below, or add them if they’re missing. Leave **TTL** as it is.

**Record 1 · the address without www (`yourbusiness.com`)**

| Type | Name | Value |
| --- | --- | --- |
| `A` | `@` | `216.198.79.1` |

**Record 2 · the www address (`www.yourbusiness.com`)**

| Type | Name | Value |
| --- | --- | --- |
| `CNAME` | `www` | `sites.aglyn.app` |

Type each value exactly as shown: no **https://**, no slashes, no spaces. **@** means the domain itself. If you see a second **A** record named **@**, or an **AAAA** record named **@**, delete it. If your provider offers an **ALIAS** or **ANAME** record, you can use one pointing to **sites.aglyn.app** in place of Record 1.

:::warning[Leave your email records alone]

Your email runs through the other records on this screen. Don’t delete or change any of these:

- **Keep:** Every **MX** record. They deliver your email.
- **Keep:** Every **TXT** record, including the one starting **v=spf1** and any verification records.
- **Keep:** Any **CNAME** named **autodiscover**, and any other record your email uses. When in doubt, leave it.
- **Keep:** The **NS** records. They say where your DNS is managed.

:::

<p className="guide-part">Part 2 · In Aglyn</p>

## Connect it to your site

### Step 3: Verify & connect {#verify-and-connect}

1. Sign in at `app.aglyn.com` and open your site.
2. Click **Admin** in the tabs along the top, then **Custom Domain** on the left.
3. In the **Custom domain** card, type your main address in the **Domain** box and click **Verify & connect**. Use the one your old site uses today, with or without www, so your search rankings carry over.

![The Custom domain card in Aglyn with a domain typed in the Domain box, beside the Verify and connect button](/img/guides/domain-card-bare.png)

*The Custom domain card, with a domain typed in. The records it lists update to your domain as you type. It lists an ALIAS row too: that’s the alternative to the A record, so you need one or the other, not both.*

:::tip[On Site Care?]

Once your two records are saved, you can email **[support@aglyn.com](mailto:support@aglyn.com)** and we’ll connect it for you. Doing it yourself? If Aglyn says it can’t see the records yet, wait 15 minutes and try again. Nothing is saved until it works.

:::

### Step 4: Wait for “live” {#step-4}

A label next to your domain shows where things stand. Click **Check status** to refresh it.

- <span className="guide-chip guide-chip--wait">yourbusiness.com — issuing certificate</span> The padlock (https) is being set up. This usually takes a few minutes.
- <span className="guide-chip guide-chip--live">yourbusiness.com — live</span> Done. Open your domain in a private window to see your site.
- <span className="guide-chip guide-chip--bad">yourbusiness.com — DNS not pointing here</span> Your DNS isn’t sending your address to Aglyn yet. Check the two records against step 2.

<p className="guide-part">After it’s live</p>

## Check that it worked

### Step 5: Open your domain {#step-5}

- Your domain opens your Aglyn site, with the padlock in the address bar.
- The other address, with or without www, forwards to it.
- Your `.aglyn.app` preview address forwards to your domain.
- Send yourself a test email at your domain’s address. It arrives as usual.

### Keep your domain renewing

Your domain stays registered where it is. Keep auto-renew on there so the address never lapses.

### Your old website

Once your Aglyn site shows at your domain, you no longer need your old website or its hosting. If you cancel it, cancel the website or hosting plan only: your domain and your email are separate and keep running. Not sure which is which? Ask us before you cancel anything.

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="connect-domain" />

## Related

- [Connect a domain (full reference)](../../../building-sites/custom-domains/connect-a-domain.md)
- [Troubleshoot a custom domain](../../../building-sites/custom-domains/troubleshooting.md)
- [Buy a domain in Aglyn](../../../building-sites/custom-domains/buy-a-domain.md)
- [All printable setup guides](/guides/printable-setup-guides)
