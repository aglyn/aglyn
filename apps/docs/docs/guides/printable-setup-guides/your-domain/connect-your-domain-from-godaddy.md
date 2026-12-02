---
slug: /guides/printable-setup-guides/connect-your-domain-from-godaddy
sidebar_position: 2
title: "Connect a GoDaddy domain to Aglyn"
sidebar_label: "GoDaddy domain"
description: "Connect your GoDaddy domain to your Aglyn website: edit the A and www records in GoDaddy DNS, keep your email working. Step by step, plus a printable PDF."
keywords:
  - "connect GoDaddy domain"
  - "GoDaddy DNS settings"
  - "GoDaddy A record"
  - "point GoDaddy domain to website"
  - "GoDaddy domain Aglyn"
image: /img/guides/og/connect-your-domain-from-godaddy.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="connect-domain-godaddy" steps={[{"name": "Open your domain’s DNS records", "anchor": "step-1"}, {"name": "Point the main address at Aglyn", "anchor": "step-2"}, {"name": "Change the www record", "anchor": "step-3"}, {"name": "Verify & connect", "anchor": "verify-and-connect"}, {"name": "Wait for “live”", "anchor": "step-5"}, {"name": "Open your domain", "anchor": "step-6"}]} />

Point your GoDaddy domain at your Aglyn site. About 15 minutes: two website records in GoDaddy, then one click in Aglyn. Your domain stays at GoDaddy, and your email isn’t touched.

<PdfGuideDownload guide="connect-domain-godaddy" />

## At a glance

1. In GoDaddy: open your DNS records
2. In GoDaddy: point the main address at Aglyn
3. In GoDaddy: point the www address at Aglyn
4. In Aglyn: Verify & connect
5. Wait for “live”
6. Check that it worked

## What changes and what stays the same

### What changes

- Visitors to your domain see your Aglyn site.
- Both `yourbusiness.com` and `www.yourbusiness.com` work. The one you connect is your main address, and the other forwards to it.
- Your site’s preview address, ending in `.aglyn.app`, forwards to your domain.

### What stays the same

- You own the domain, and it stays registered with GoDaddy.
- Your email isn’t affected. You change only the two website records and leave the email records alone.

## What you’ll need

- **About 15 minutes at a computer.** GoDaddy’s DNS screen is much easier on a full-size screen than on a phone.
- **Your GoDaddy login** for the account your domain is in. If the domain has Domain Protection, GoDaddy asks for a verification code before it saves a change.
- **Your Aglyn login.** On Site Care, you can skip Part 2 and we’ll do it (see [Verify & connect](#verify-and-connect)).

Wherever you see **yourbusiness.com**, use your own domain.

<p className="guide-part">Part 1 · In GoDaddy</p>

## Point the main address at Aglyn

:::tip[Pick a quiet time]

From step 2 until step 4 is done, your address may show no website. Doing Part 2 right after Part 1 keeps that to a few minutes.

:::

### Step 1: Open your domain’s DNS records {#step-1}

1. Go to `dcc.godaddy.com/control/portfolio` and sign in. This is your Domain Portfolio.
2. Select your domain to open its **Domain Settings** page.
3. Select **DNS** to see its DNS records.

### Step 2: Point the main address at Aglyn {#step-2}

Find the **A** record whose **Name** is **@**. Right now it points at your old website. Select **Edit** beside it, change its **Value** to the address below, and select **Save**.

**The address without www (`yourbusiness.com`)**

| Type | Name | Value |
| --- | --- | --- |
| `A` | `@` | `216.198.79.1` |

Leave **TTL** as it is, then select **Save**.

:::tip[More than one A record named @?]

Delete the others with the trash can beside each one, so this is the only **A** record named **@**. Delete any **AAAA** record named **@** too. Write down what they said first if you’d like a record of them.

:::

:::warning[If GoDaddy won’t let you edit it]

The domain is probably set to forward somewhere, or connected to a GoDaddy website. Under **DNS**, open **Forwarding** and remove any forwarding on the domain, then try again. If it’s connected to a GoDaddy website, email us at [support@aglyn.com](mailto:support@aglyn.com) and we’ll sort it out with you.

:::

## Point the www address at Aglyn

### Step 3: Change the www record {#step-3}

On the same screen, find the **CNAME** record whose **Name** is **www**. Its **Value** is probably **@** today. Select **Edit** beside it, change its **Value** to the address below, and select **Save**.

**The www address (`www.yourbusiness.com`)**

| Type | Name | Value |
| --- | --- | --- |
| `CNAME` | `www` | `sites.aglyn.app` |

Enter each value just as shown, with no **https://**, no slashes and no spaces. The **@** means “the domain itself”.

:::warning[Leave your email records alone]

Your email runs through the other records on this screen. Don’t delete or change any of these:

- **Keep:** Every **MX** record. They deliver your email.
- **Keep:** Every **TXT** record, including the one starting **v=spf1** and any verification records.
- **Keep:** Any **CNAME** named **autodiscover**, and any other record your email uses. When in doubt, leave it.
- **Keep:** The **NS** records. They keep your DNS at GoDaddy.

:::

### When you’re done, your website records read

| Type | Name | Value |
| --- | --- | --- |
| A | @ | 216.198.79.1 |
| CNAME | www | sites.aglyn.app |

That’s everything in GoDaddy. Keep it open in case you need to check a record, and move on to Aglyn.

<p className="guide-part">Part 2 · In Aglyn</p>

## Connect it to your site

### Step 4: Verify & connect {#verify-and-connect}

1. Sign in at `app.aglyn.com` and open your site.
2. Click **Admin** in the tabs along the top, then **Custom Domain** on the left.
3. In the **Custom domain** card, type your main address in the **Domain** box and click **Verify & connect**. Use the one your old site uses today, with or without www, so your search rankings carry over.

![The Custom domain card in Aglyn with yourbusiness.com typed in the Domain box, beside the Verify and connect button](/img/guides/domain-card-bare.png)

*The Custom domain card. GoDaddy has no ALIAS records, so you used the A and CNAME rows and skip the ALIAS row.*

:::tip[On Site Care?]

Once your two records are saved, you can email **[support@aglyn.com](mailto:support@aglyn.com)** and we’ll connect it for you. Doing it yourself? If Aglyn says it can’t see the records yet, wait 15 minutes and try again. Nothing is saved until it works.

:::

### Step 5: Wait for “live” {#step-5}

A label next to your domain shows where things stand. Click **Check status** to refresh it.

- <span className="guide-chip guide-chip--wait">yourbusiness.com — issuing certificate</span> The padlock (https) is being set up. This usually takes a few minutes.
- <span className="guide-chip guide-chip--live">yourbusiness.com — live</span> Done. Open your domain in a private window to see your site.
- <span className="guide-chip guide-chip--bad">yourbusiness.com — DNS not pointing here</span> GoDaddy isn’t sending your address to Aglyn yet. Check your records against steps 2 and 3.

<p className="guide-part">After it’s live</p>

## Check that it worked

### Step 6: Open your domain {#step-6}

- Your domain opens your Aglyn site, with the padlock in the address bar.
- The other address, with or without www, forwards to it.
- Your `.aglyn.app` preview address forwards to your domain.
- Send yourself a test email at your domain’s address. It arrives as usual.

### Keep your domain renewing

Your domain stays registered with GoDaddy. Keep auto-renew on there so the address never lapses.

### Your old website

Once your Aglyn site shows at your domain, you no longer need your old website. If it’s a GoDaddy website or hosting plan, cancel that plan only and keep the domain and your email. Not sure which is which? Ask us before you cancel anything.

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="connect-domain-godaddy" />

## Related

- [Connect a domain (full reference)](../../../building-sites/custom-domains/connect-a-domain.md)
- [Troubleshoot a custom domain](../../../building-sites/custom-domains/troubleshooting.md)
- [Connect your domain from any registrar](/guides/printable-setup-guides/connect-your-domain)
- [All printable setup guides](/guides/printable-setup-guides)
