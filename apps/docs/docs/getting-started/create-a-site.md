---
sidebar_position: 1
title: Create a site
description: Sign in, create your first site, and understand what a site contains.
---

# Create a site

A **site** is one website you own in Aglyn — its pages, theme, data, domain, and
settings. Everything you build lives under a site, and you can own several.

![The All Sites page: the site allowance beside Create site, the Tasks due and CRM at a glance cards, and the search box and Filters button above the site cards, each with its status pill, Aglyn domain, custom domain, and Visit and Manage actions](/img/getting-started/sites-page.png)

## Create your first site

1. Sign in to the console.
2. Choose **Create site** on the **All Sites** page, or in the **site switcher** in
   the app bar (top-left). With no workspace yet, **Create site** on the empty console
   sets your workspace up first, then opens the same window in it.
3. Give it a name. Aglyn suggests a subdomain from it and checks that it is free as
   you type, so the site has a real address from the first moment — you can attach a
   [custom domain](../building-sites/custom-domains/overview.md) later.

   Under the name, you can add your [logo and favicon](#logo-and-favicon) now, or leave
   them for later.

   Where your workspace sells with Commerce, the window (in the console and in the
   Aglyn app) also asks **Do you charge sales tax?**: **No**, **A fixed rate** (enter the
   **Rate %**, your **Country** and, optionally, your **State**) or **Stripe Tax**, which
   the register can't calculate for an in-person sale. Nothing is chosen for you, and you can
   leave it: your store then can't take a sale until you decide in **Products → Taxes**,
   and the register and **Card readers** remind you first. You can change the answer
   any time in [Tax settings](../commerce-and-bookings/commerce/overview.md#tax-settings).

   When you can use Aglyn AI, **Create site** opens **Start your site**, which asks
   for the name and address and how you want to start: **Start from the starter
   site**, or **Start with AI**, which plans your pages from a few questions — see
   [Start a new site with AI](../ai/start-with-ai.md). Nothing is created until you
   choose, and nothing is chosen for you.

   **Start from the starter site** asks you to **Choose a style** first: 21 cards,
   each with a picture of an example home page in that style — Business & services,
   Home services & trades, Restaurant & café, Photography and more. No card is
   selected until you click one, and **Create site** stays unavailable until you do.
   Choosing **Create site** then creates the site with the starter described below,
   in the style you chose — its built-in theme, brand color and fonts — and
   publishes it at once. The console says so: **Your site is live**, with the
   site's address, **View your site** and **Edit your pages**. **Back** returns to
   the first step, and closing the window creates nothing.

   ![Start your site's Choose a style step: style cards for Business & services, Home services & trades, Law, finance & consulting and more, each with a picture of an example home page and a line about the look, none of them selected, with Back, and Create site unavailable beside Choose a style to continue](/img/getting-started/create-site-choose-style.png)

   **Choose your starter is rolling out**, and your workspace may not have it yet. Where
   it is on, **Start from a starter site** (or, without Aglyn AI, **Create site** itself)
   opens **Choose your starter** in place of the style cards: Aglyn's styles come first,
   then starters from the marketplace. A card with a price says so, and you buy it right
   there, before the site is made. Nothing is chosen for you, **Create site** waits until you pick a
   starter, and closing the window creates nothing. See
   [Site starters](../building-sites/site-templates/site-starters.md).

   Otherwise **Create site** asks for the name, the address and the style in one
   window: choose a style card, then **Create site**, which stays unavailable until a
   style is chosen. The starter is a complete website, published and open to search
   engines from the first visit:

   - a **Home** page at the site root with the sections an ordinary business site
     has — a hero with your site's name, what you offer, an about section, a photo
     gallery, testimonials, frequently asked questions, a call to action and a
     working contact form. Each section says how to make it yours, and the photos
     are placeholders to swap for your own under **Media**;
   - a shared **header and footer** layout every page you add renders inside, with
     your logo or, without one, your site's name, and search, a light/dark switch and a
     Contact button. It is the site's one shared layout on the Free plan;
   - a **theme** in the style you chose — a built-in theme with that style's brand
     color and fonts — under **Setup → Theme**, where you can pick another or
     change its colors and fonts any time, and a title, description and sharing
     image under **Setup → SEO**.

   Open the Home page from **Pages** to make it your own: once you publish your
   changes it is your home page like any other, and a starter applied later adds
   its pages beside it instead of replacing it. Or replace it: the first page you
   publish at the site root — one you build, one the AI drafts for you, or a
   [starter template](../building-sites/site-templates/overview.md)'s home page —
   takes over `/`, and the starting Home page is kept as an unpublished draft.
4. You land on the new site's dashboard. Its **Setup** page (titled *Host Setup*) has
   tabs for Basic details, SEO, Tracking, Theme, and Emails; the custom domain and the
   activity log are under **Admin**. To start building
   rather than configuring, use the **Pages** tab in the site navigation — see
   [Publish your first page](publish-your-first-screen.md).

:::tip Name collisions
Site names must be unique enough to generate a valid subdomain. If a name is taken,
the console says so as you type and suggests available variations to pick.
:::

## Add your logo and favicon {#logo-and-favicon}

**Create site** has three optional fields under the name. None of them is needed to
create the site, and you can add or change all three later in **Setup**.

| Field | What it does |
| --- | --- |
| **Logo** | Shown in the header and the footer in place of your site's name. |
| **Logo for dark backgrounds** | Shown in place of the logo to visitors in dark mode. Without one, they see the logo. |
| **Favicon** | The small icon in the browser tab. Leave this blank to use your logo. |

Choose a PNG, JPEG, WebP or SVG file, up to 15 MB; a favicon can also be an ICO file. For
a logo, a square image at least 512 px wide, with the logo filling about 80% of it and a
little space around it, looks right everywhere it is shown. Each field shows a preview,
and **Remove** takes the file away again.

The files go into your new site's media library when the site is created, before an AI
start begins, so the AI uses your logo too. If one can't be uploaded, your site is still
created, and Aglyn tells you which file didn't make it. Add it under **Setup**: the logos
are in **Basic details → Site logo**, and the favicon is in **SEO → Favicon**.

![Start your site: the site name and subdomain, then Logo and favicon with a logo and a logo for dark backgrounds chosen, each previewed on the background it will be seen on with Remove beside it, and Favicon empty with Leave this blank to use your logo](/img/getting-started/create-site-logo.png)

The header and footer that show your logo are the starter's. To change how the logo sits
in them, open the layout under **Layouts**: each logo is an ordinary **Image** element.

## What a site contains

- **Pages & layouts** — the pages and the shared frames they render in.
- **Data** — the datasets this site can see. Variables and functions are under
  **Logic**, and workflows and actions under **Automation**.
- **Media** — images, video, and files, organized in folders.
- **Setup** — your business details, theme, SEO, tracking, and emails, each in its own
  section.
  The **Site logo** card (Details tab) sets your brand mark: it's shown on the
  live site's page-navigation loading overlay — a themed, blurred scrim with a
  progress bar. Without a logo, the loader shows your site name instead. Add a
  **Dark mode** logo too if yours is hard to see on a dark background: visitors
  browsing in dark mode see it on the loader and error pages, and without one
  they see the light mode logo.
- **Billing** — the plan and usage meters that gate features and quotas.

## Your site's details {#site-details}

A site's details are what it is called, where it is served from, who the business
behind it is, and how it presents itself. The cards below are the ones to fill in first.

### Basic details {#basic-details}

The **Basic details** card, under **Site Admin → General**, names your site, sets its
Aglyn address and picks the time zone its dates are read in — fill in a display name
and a subdomain, then press **Update**.

- **Display name** — what the site is called in the console. See [below](#display-name).
- **Subdomain** — the site's address on Aglyn. See [below](#subdomain).
- **Time zone** — the day a published post is dated on this site. Leave it unset and the
  site follows your workspace's time zone; clear it with the **✕** to go back to that.

### Display name {#display-name}

The **Display name** is what the site is called inside the console — the site switcher,
breadcrumbs, the Sites list and notifications — up to 30 characters. Visitors can see it
too: the loading screen between pages shows it when the site has no logo, and it stands
in for your business name until you set one in [Business details](#business-details).
The title in a visitor's browser tab is your site's SEO **Title**, set under
**Setup → SEO**.

### Subdomain {#subdomain}

The **Subdomain** is your site's free address, up to 15 characters, and it works from
the moment the site exists. On aglyn.com it is the `name` in `name.aglyn.app`. It keeps
working after you [connect your own domain](../building-sites/custom-domains/connect-a-domain.md).
Changing it changes that address, so links to the old one stop working.

### Business details {#business-details}

**Setup → Business profile** opens on the **Business details** card, the one place your
business's details are entered. Your pages, your site's emails, quotes, invoices and
waivers, and your search listings all read them from here, so you type each one once.

- **Business name** — the name customers know you by. Leave it empty to use the
  site's display name.
- **Slogan** — a short line about your business, up to 120 characters, shown wherever a
  page uses it.
- **Phone** — as customers should dial it, such as +1 512-555-0100.
- **Email** — where customers write to you.
- **Street**, **City**, **State or region**, **Postal code** and **Country** — your
  postal address. Fill in what applies; every part is optional. A site that has an older
  address saved as one block of text shows it under **Street** until you enter the parts.
- **Social links** — a label and an address for each profile, up to 8.

Press **Update** to save. Choose **Show what your pages can use** to see the
[site details variables](../building-sites/bindings/overview.md#site-details) these fill
in, with what each one says on your site.

Your business type, opening hours and the areas you serve are under
**Setup → SEO → Local business**.

### Site logo {#site-logo}

The **Site logo** card sets your brand mark: pick a **Light mode** logo from your media
library — square, at least 512 px, the logo filling about 80% with a little space around
it, as an SVG or a PNG — and add a **Dark mode** one if yours is hard to see on a dark
background. Your live site shows it on the loading overlay between pages, and on error
pages, and a site created since November 2026 shows it in its header and footer too;
without a logo it shows the site name instead, and dark-mode visitors see the light logo
when no dark one is set.

### Emails this site sends {#site-emails}

**Setup → Emails** lists the emails your site sends its own customers, grouped by the
feature that sends them. Press **Design** to make one your own in the Besigner, **Edit** to change one you
have customized, and **Reset to default** to go back to the built-in design. A group
marked *Not enabled on this site* sends nothing until that feature is switched on.

## Site Admin {#site-admin}

**Site Admin** holds the controls that take the **Manage site settings** permission, kept
apart from Setup so a collaborator never trips over them. Open it from the site
navigation; its sections are:

- **General** — the site's basic details.
- **Plugins** — which of the workspace's plugins run on this site. See
  [Plugins on one site](../guides/install-your-first-plugin.md#site-plugins).
- **Custom Domain** — [connect your own domain](../building-sites/custom-domains/connect-a-domain.md).
- **Security** — who can reach the site.
- **Error pages** — the [pages shown when something goes wrong](../building-sites/site-protection/error-screens.md).
- **Activity** — the full log of changes made to the site.
- **Backup & template** — [download a backup or import a package](../building-sites/site-backup-and-packages.md).
- **Danger zone** — deleting the site.

### Who can open Site Admin {#who-can-open-site-admin}

Opening Site Admin takes the **Manage site settings** permission on the site, which the
site's admins hold by default, and workspace owners and admins are admins of every site.
Anyone else who follows a link to it is told so instead of seeing the sections. To get in,
ask a site admin or a workspace owner to raise your role on this site or grant you the
permission — see [Site permissions](../workspace-and-billing/teams-and-roles/custom-roles.md#site-permissions).

## Switching between sites

Use the site switcher in the app bar at any time. It lists your most recently used sites
first; with more than a handful, type in the **Find site…** box to search every site you
belong to by name, or choose **View all sites**. Your current site's display name appears
in the breadcrumbs so you always know which site you're editing.

## Next

- [Take the console tour](console-tour.md)
- [Publish your first page](publish-your-first-screen.md)
