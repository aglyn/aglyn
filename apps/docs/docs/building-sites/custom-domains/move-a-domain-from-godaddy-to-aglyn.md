---
sidebar_position: 1.75
title: "Transfer a domain from GoDaddy to Aglyn"
sidebar_label: "Transfer a domain from GoDaddy"
description: "Transfer a GoDaddy domain into your Aglyn workspace: unlock it, get the code, approve it, then bring its email records over. With a printable PDF."
keywords:
  - "transfer GoDaddy domain"
  - "GoDaddy authorization code"
  - "unlock GoDaddy domain"
  - "move domain from GoDaddy"
  - "domain transfer Aglyn"
image: /img/guides/og/move-a-domain-from-godaddy-to-aglyn.jpg
---

{/* Generated from the printable guide's source by build-docs-pages.py. Edit the guide, then re-run. */}

import { PdfGuideDownload, PdfGuidePageSchema } from '@site/src/components/PdfGuides';

<PdfGuidePageSchema guide="move-domain-from-godaddy" steps={[{"name": "Write down your records", "anchor": "step-1"}, {"name": "Unlock it and get the transfer code", "anchor": "step-2"}, {"name": "Transfer it in", "anchor": "step-3"}, {"name": "In GoDaddy: approve it, to finish sooner", "anchor": "step-4"}, {"name": "When it arrives: bring its DNS to Aglyn", "anchor": "step-5"}]} />

Bought your domain at GoDaddy? Move it, and its yearly bill, to your Aglyn workspace. It renews with your other Aglyn domains, and you manage its records, email included, in the same place as your site.

<PdfGuideDownload guide="move-domain-from-godaddy" />

## At a glance

1. In GoDaddy: write down your records
2. In GoDaddy: unlock it and get the code
3. In Aglyn: transfer it in
4. In GoDaddy: approve it, to finish sooner
5. When it arrives: bring its DNS to Aglyn

## Before you start

- **Your domain already shows your Aglyn site.** If it doesn’t yet, follow [Connect a GoDaddy domain to Aglyn](/building-sites/custom-domains/connect-your-domain-from-godaddy) first, so your site stays live the whole time.
- **Your GoDaddy login**, for the account the domain is in, and access to the domain’s **registrant email**: GoDaddy sends the transfer code there.
- **Your Aglyn login**, as the workspace owner or an admin, on a plan that includes domains (Starter and above), and a card on your plan.
- **About 20 minutes**, then up to about a week while the transfer completes, or less if you approve it.

### Can’t move it yet?

GoDaddy can’t move a domain for 60 days after it was bought or transferred in, or after a contact change you agreed to lock it for. Until then, keep it pointed at Aglyn and leave auto-renew on in GoDaddy.

### Email through GoDaddy?

If your email at this domain comes from GoDaddy, such as Microsoft 365 from GoDaddy, ask GoDaddy how moving the domain affects it before you start, and keep its records to add in Aglyn.

Wherever you see **yourbusiness.com**, use your own domain.

<p className="guide-part">In GoDaddy</p>

## Get your domain ready to move

### Step 1: Write down your records {#step-1}

1. Go to `dcc.godaddy.com/control/portfolio` and sign in. Select your domain, then **DNS**.
2. Write down, or take a screenshot of, every record, especially your email records: every **MX** and **TXT** record, and any **CNAME** your email uses, such as **autodiscover**.

You add them again in Aglyn in step 5, so your email keeps working after the move.

### Step 2: Unlock it and get the transfer code {#step-2}

1. In your Domain Portfolio, select your domain to open its **Domain Settings**.
2. Under **Transfer**, switch the lock **off**, so the domain can move. It saves by itself, and can take up to 90 minutes to show.
3. If your domain has **Domain Protection**, GoDaddy asks you to confirm it’s you, and may ask you to turn the protection down to none first.
4. Still under **Transfer**, select **Transfer to Another Registrar**, read the checklist and select **Continue with transfer**.
5. Select **Click here to see Authorization Code**, then **Copy to Clipboard**. GoDaddy also emails the code to the domain’s registrant email.

GoDaddy turns off its domain privacy at this point. If you use **DNSSEC** on this domain, turn it off too, or the transfer can’t complete.

:::tip[Keep the site live]

Don’t change your DNS records or nameservers in GoDaddy while it moves. Your site and email keep working the whole time on the records you have now.

:::

<p className="guide-part">In Aglyn</p>

## Transfer it in, and bring its DNS over

### Step 3: Transfer it in {#step-3}

1. Sign in at `app.aglyn.com`, open your workspace’s **Domains** page and click **Transfer a domain in**.
2. Type your domain and click **Check price**. You pay one year at the renewal price, because a transfer adds a year to the domain.
3. Paste GoDaddy’s authorization code into the **transfer code** box (same thing, different name), fill in **Who the domain is registered to**, tick the registration terms, and click **Transfer**.

The domain’s row reads **Moving here**, and we email you when it arrives. If it doesn’t complete, the charge is refunded and we email you why.

### Step 4: In GoDaddy: approve it, to finish sooner {#step-4}

1. Go to `dcc.godaddy.com/control/transfers`, select **Transfers Out**, then the **In Progress** tab.
2. Tick your domain and select **Approve Transfer**.

Approved, it usually completes within about 30 minutes. If you don’t approve it, GoDaddy approves it by itself within 7 days.

### Step 5: When it arrives: bring its DNS to Aglyn {#step-5}

1. Open the domain on the **Domains** page. If its site reads **Not connected**, click **Connect to a site** and pick your site.
2. Click **Use Aglyn’s nameservers** and confirm. Your site’s records are set for you and show **Managed by Aglyn**.
3. Under **DNS records**, click **Add record** for each email record you wrote down in step 1, with the same type, name, value and, for MX, priority.

Do this the day it arrives: the records your domain used are still at GoDaddy until you do. Changes can take up to 48 hours to reach everyone.

:::note[Stuck on a step?]

Email us, and we’ll get you through it. [support@aglyn.com](mailto:support@aglyn.com)

:::

## Download and print this guide {#download}

Every step above is in the PDF, laid out to print on letter paper or to send to whoever does the job.

<PdfGuideDownload guide="move-domain-from-godaddy" />

## Related

- [Manage your domains](/building-sites/custom-domains/manage-domains)
- [Connect a GoDaddy domain to Aglyn](/building-sites/custom-domains/connect-your-domain-from-godaddy)
- [Troubleshoot a custom domain](/building-sites/custom-domains/troubleshooting)
- [All setup guides, with PDF downloads](/guides/setup-guides)
