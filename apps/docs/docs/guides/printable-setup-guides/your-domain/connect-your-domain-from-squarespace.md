---
slug: /guides/printable-setup-guides/connect-your-domain-from-squarespace
sidebar_position: 3
title: "Connect a Squarespace domain to Aglyn"
sidebar_label: "Squarespace domain"
description: "Keep your domain at Squarespace and point it at Aglyn: remove the Squarespace defaults, add two DNS records, verify. Step by step, plus a printable PDF."
keywords:
  - "connect Squarespace domain"
  - "Squarespace DNS settings"
  - "Squarespace custom records"
  - "move off Squarespace keep domain"
  - "Squarespace domain Aglyn"
image: /img/guides/og/connect-your-domain-from-squarespace.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="connect-domain-squarespace" steps={[{"name": "Open your domain’s DNS settings", "anchor": "step-1"}, {"name": "Remove the Squarespace defaults", "anchor": "step-2"}, {"name": "Add each record under Custom Records", "anchor": "step-3"}, {"name": "Verify & connect", "anchor": "verify-and-connect"}, {"name": "Wait for “live”", "anchor": "step-5"}, {"name": "Open your domain", "anchor": "step-6"}]} />

Point your Squarespace domain at your Aglyn site. About 15 minutes: two records in Squarespace, then one click in Aglyn. Your domain stays registered with Squarespace, and your email isn’t touched.

<PdfGuideDownload guide="connect-domain-squarespace" />

## At a glance

1. In Squarespace: open DNS Settings
2. In Squarespace: remove the defaults
3. In Squarespace: add the two Aglyn records
4. In Aglyn: Verify & connect
5. Wait for “live”
6. Check that it worked

## What changes and what stays the same

### What changes

- Visitors to `www.yourbusiness.com` see your Aglyn site.
- `yourbusiness.com`, without the www, forwards to it.
- Your site’s preview address, ending in `.aglyn.app`, forwards to your domain.

### What stays the same

- You own the domain, and it stays registered with Squarespace.
- Your email isn’t affected, because you change only the website records.
- Any email service you pay for through Squarespace keeps billing there, as it does today.

## What you’ll need

- **About 15 minutes at a computer.** Squarespace’s DNS screen is much easier on a full-size screen than on a phone.
- **Your Squarespace login** for the account your domain is in.
- **Your Aglyn login.** On Site Care, you can skip Part 2 and we’ll do it (see [Verify & connect](#verify-and-connect)).

Wherever you see **yourbusiness.com**, use your own domain.

<p className="guide-part">Part 1 · In Squarespace</p>

## Open DNS Settings and clear the defaults

:::tip[Pick a quiet time]

From step 2 until step 4 is done, your domain shows no website. Doing Part 2 right after Part 1 keeps that to a few minutes. An evening or a weekend morning is a good time.

:::

### Step 1: Open your domain’s DNS settings {#step-1}

1. Go to `account.squarespace.com/domains` and sign in.
2. Click your domain.
3. Click **DNS**, then **DNS Settings**.

### Step 2: Remove the Squarespace defaults {#step-2}

Find the **Squarespace Defaults** section. Its records point your domain at your Squarespace website: four **A** records named **@** and a **CNAME** named **www** that points to **ext-sq.squarespace.com**. Click the red trash can for the section and confirm.

Squarespace notes that your domain can’t point to another site while these defaults are in place, which is why they go first.

:::warning[Leave your email records alone]

Your email runs through the other records on this screen. Don’t delete or change any of these:

- **Keep:** Every **MX** record. They deliver your email.
- **Keep:** Every **TXT** record, including the one starting **v=spf1** and any verification records, such as **google-site-verification**.
- **Keep:** Any **CNAME** named **autodiscover**, and any other record your email uses. When in doubt, leave it.
- **Keep:** The **NS** records. They keep your DNS at Squarespace.

:::

## Add the two Aglyn records

### Step 3: Add each record under Custom Records {#step-3}

Scroll to **Custom Records** and click **Add Record**. Fill in the first record below and click **Save**. Then click **Add Record** again for the second one.

**Record 1 · your main address (`www.yourbusiness.com`)**

| Type | Name | Data |
| --- | --- | --- |
| `CNAME` | `www` | `sites.aglyn.app` |

**Record 2 · the address without www (`yourbusiness.com`)**

| Type | Name | Data |
| --- | --- | --- |
| `A` | `@` | `216.198.79.1` |

For an A record, Squarespace may call the **Data** box **IP Address**. Leave **TTL** as it is.

:::tip[Type it exactly]

Enter each value just as shown, with no **https://**, no slashes and no spaces. The **@** means “the domain itself”.

:::

### When you’re done, your website records should read

| Type | Name | Data |
| --- | --- | --- |
| CNAME | www | sites.aglyn.app |
| A | @ | 216.198.79.1 |

And no other **A** record named **@**, and no other record named **www**. Your email records are still there. That’s everything in Squarespace. Move straight on to Aglyn.

<p className="guide-part">Part 2 · In Aglyn</p>

## Connect it to your site

### Step 4: Verify & connect {#verify-and-connect}

1. Sign in at `app.aglyn.com` and open your site.
2. Click **Admin** in the tabs along the top, then **Custom Domain** on the left.
3. In the **Custom domain** card, type `www.yourbusiness.com` in the **Domain** box and click **Verify & connect**.

![The Custom domain card in Aglyn with www.yourbusiness.com typed in the Domain box, beside the Verify and connect button](/img/guides/domain-card-www.png)

*The Custom domain card. You added its CNAME and A rows in Squarespace, so you skip the ALIAS row. Connect the www address: it’s the one Squarespace sites use, and the other one forwards to it. If your old site used the address without www, connect that one instead.*

:::tip[On Site Care?]

Once your two records are saved, you can email **[support@aglyn.com](mailto:support@aglyn.com)** and we’ll connect it for you. Doing it yourself? If Aglyn says it can’t see the records yet, wait 15 minutes and try again. Nothing is saved until it works.

:::

### Step 5: Wait for “live” {#step-5}

A label next to your domain shows where things stand. Click **Check status** to refresh it.

- <span className="guide-chip guide-chip--wait">www.yourbusiness.com — issuing certificate</span> The padlock (https) is being set up. This usually takes a few minutes.
- <span className="guide-chip guide-chip--live">www.yourbusiness.com — live</span> Done. Open your domain in a private window to see your site.
- <span className="guide-chip guide-chip--bad">www.yourbusiness.com — DNS not pointing here</span> Squarespace isn’t sending your address to Aglyn yet. Check your records against step 3.

<p className="guide-part">After it’s live</p>

## Check that it worked

### Step 6: Open your domain {#step-6}

- `www.yourbusiness.com` opens your Aglyn site, with the padlock in the address bar.
- `yourbusiness.com` forwards to it.
- Your `.aglyn.app` preview address forwards to your domain.
- Send yourself a test email at your domain’s address. It arrives as usual.

### Keep your domain renewing

Your domain stays registered with Squarespace. Keep auto-renew on there so the address never lapses.

### Your Squarespace website plan

Once your Aglyn site shows at your domain, you no longer need the Squarespace website. If you cancel it, cancel the website plan only. Your domain and any email you pay for through Squarespace are separate subscriptions and keep running. Before you cancel, open **Billing** in Squarespace and check they’re listed on their own. Not sure which is which? Ask us before you cancel anything.

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="connect-domain-squarespace" />

## Related

- [Switch from Squarespace](../../switching-to-aglyn/switch-from-squarespace.md)
- [Connect a domain (full reference)](../../../building-sites/custom-domains/connect-a-domain.md)
- [Troubleshoot a custom domain](../../../building-sites/custom-domains/troubleshooting.md)
- [All printable setup guides](/guides/printable-setup-guides)
