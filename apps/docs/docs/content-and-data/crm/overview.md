---
sidebar_position: 1
title: CRM
description: One place for the people who interact with your sites — contacts captured from forms, members, orders and bookings, with leads, companies, a deals pipeline, tasks, a timeline, reports and custom fields.
---

# CRM

The **CRM** is where your team works the people who interact with your sites.
Aglyn builds the contact list on its own from everything a visitor does — a
form submitted, an account created, an order placed, a booking made — and the
CRM puts the rest of a sales team's records around that list: leads to qualify,
the companies people work for, a deals pipeline, tasks, a timeline of calls and
meetings, reports, and the custom fields your business describes people by.

In the console the plugin is called **CRM**. It is one tab, and a hub of eight
sections, each with its own address under your site at
`…/hosts/{site}/crm/<section>`; a bare `…/crm` lands on the first. The same hub
opens at the **organization** level, over every site at once, at
`…/{organization}/crm/<section>` — see
[At the organization level](#at-the-organization-level). The surface was called
**Contacts** while it was a single list, and a link kept from then — the older
`…/contacts` address, under a site or under the organization — still opens the
hub.

![The Contacts section of the CRM: Import, Export… and New contact in the card's header, the contacts table with two rows selected, the bulk bar offering Add tag, Remove tag, Set owner, Set stage, Set company, Add to list, Share with sites…, Export… and Remove from this site, and the table's own Columns, Filters, Export and Search controls](/img/contacts/crm-contacts.png)

```mermaid
flowchart LR
  F[Form submissions] --> C[(Contact)]
  M[Site members] --> C
  O[Orders] --> C
  B[Bookings] --> C
  L[Leads] -- convert --> C
  C --- Co[Companies]
  C --- D[Deals]
  C --- T[Tasks & activities]
  C --> S[Segments]
  S --> E[Email campaigns]
```

## What's in the CRM area

| Section | Address | What lives there |
| --- | --- | --- |
| **[Contacts](./contact-record.md)** | `/crm/contacts` | Every person your site may see, as a list with Owner and Stage columns, filters and search; a person's own page is `/crm/contacts/{id}`. [import](./import.md) and [export](./export.md), [bulk actions](./bulk-actions.md), [saved views](./views.md) and the [timeline](./activities.md) live here too. |
| **[Leads](./leads.md)** | `/crm/leads` | People a site has captured but not yet qualified — a status, an owner and notes on each, and a conversion into a contact, a company and a deal. [CSV import and export](./leads.md#import-from-csv) too. |
| **[Companies](./companies.md)** | `/crm/companies` | The organizations your contacts belong to, keyed by domain — a captured contact is linked to the company at their email domain on its own; a company's page is `/crm/companies/{id}`. [import](./companies.md#import) and [export](./companies.md#export) and [bulk actions](./bulk-actions.md#companies) too. |
| **[Deals / Opportunities](./deals.md)** | `/crm/deals` | The sales pipeline — open deals by stage, with an amount, an owner and an expected close, as a board or a table with [export and bulk actions](./bulk-actions.md#deals); a deal's page is `/crm/deals/{id}`. |
| **[Tasks](./tasks.md)** | `/crm/tasks` | Calls, emails, meetings and to-dos by due date, each linked to the contact, company or deal it is for, with [export and bulk actions](./bulk-actions.md#tasks). |
| **[Reports](./reports.md)** | `/crm/reports` | New contacts over time, sources and the lifecycle funnel, conversion by source, the lead funnel, the open pipeline and its forecast, won and lost, activity by teammate, and the task load — every table exportable as CSV. |
| **[Fields](./custom-fields.md)** | `/crm/fields` | The custom fields on a contact — text, number, date, choice, checkbox, link or currency — which a form field can save into. |
| **[Settings](./settings.md)** | `/crm/settings` | What the CRM does on its own for every site in the workspace — whether a company is created from a captured contact's work email domain — and the [email templates](./email-templates.md) your team sends from a record. |

Three things cut across the sections rather than having one of their own.
**Saved views** keep a list's filters, columns and sort under a name on every
section that has a list, shareable and linkable; see
[Saved views](./views.md). **Activities** — the calls, emails, meetings and
notes your team logs — are filed from the page of the record they are about
and read in that record's timeline; see
[Activities & the timeline](./activities.md). **Automations** can start on
what happens in the CRM and act on it; see
[Automations for the CRM](./automations.md).

Every record here is also on the [REST API](/api/): contacts under
`/v1/contacts`, and companies, pipelines, deals, tasks and activities under one
pair of scopes, `crm:read` and `crm:write`.

## Unified ingestion

Contacts are ingested from across your site:

- [Form](../forms/overview.md) submissions
- Site **members** (sign-ups)
- **Orders** from [commerce](../../commerce-and-bookings/commerce/overview.md)
- **Bookings** from [scheduling](../../commerce-and-bookings/bookings/overview.md)

Duplicate signals from the same person are unified into one contact. A person
your site has met but not yet qualified is a [lead](./leads.md) instead — a
record of its own, with no contact beside it — and converting the lead is what
makes the contact. A person who is already a contact is never filed as a lead.

Every plan with the CRM includes a **CRM records band** — one number for contacts,
companies and deals together. Paid tiers never drop a record: growth past the band
meters as overage on the monthly invoice. Free has no CRM, but the same count caps what
its sites capture — past 100 records a site adds no new person. See
[CRM records](../../workspace-and-billing/billing-and-plans/overview.md#crm-records)
under Billing & plans.

## What each plan includes {#what-each-plan-includes}

| | Free | Starter and above |
| --- | --- | --- |
| **The CRM** — Leads, Contacts, Companies, Deals, Tasks, Reports, Fields and Settings; working a lead — status, owner, notes, conversion and import; on Contacts, **New contact**, **Import**, saved views, and every edit to a contact — profile, tags, notes, owner, lifecycle stage, company, custom fields, tasks, deals, files, logged calls and activities and merges — one record at a time or from the bulk bar; CSV export and **Erase this person** from the CRM's own pages; the two CRM dashboard cards; the CRM automation steps; the CRM's REST API resources | None. The **CRM** tab stays in the navigation, and every section is shown locked beside the upgrade notice | Yes |
| **One-to-one email** from a record | None | A daily cap by tier — see [One-to-one email](../../workspace-and-billing/billing-and-plans/overview.md#one-to-one-email) |
| **Capture** — member sign-ups and orders updating the person in Contacts; bookings and forms with lead routing on filing a lead; other forms and newsletter opt-ins landing on whichever record the person is | Yes, up to the 100-record band | Yes |
| **Privacy requests** — exporting every contact and every lead, and erasing a person, from [Settings → Privacy](../../workspace-and-billing/signing-in-and-sessions.md#privacy-requests) | Yes | Yes |

The CRM is for a plan that includes it, from **Starter**, while the subscription is
live. On Free — and on a paid plan whose subscription has ended — the **CRM** tab stays
in the navigation, every section is drawn locked in the rail beside a notice that the
CRM is not included in your current plan, with **View plans**, and a bare `…/crm` shows
that notice. Nothing in the CRM can be read or changed there: not in the console, not
through its routes, and not over the REST API, whose CRM resources refuse with
`plan_required`.

Capture does not wait for the plan. Every form submission, sign-up, order or booking
that carries an email address updates the person's record — a
[lead](./leads.md#what-makes-a-lead) from a booking or a form with lead routing on, a
contact from a sign-up or an order — exactly as on a paid plan. Those records are kept, up to Free's 100 people (contacts and
leads together), and are there when the plan includes the CRM. Past 100, a form entry is
still saved under Forms but no new person is added, and none is added later from those
entries; someone already kept is still updated. Members holding **Privacy requests**, which workspace owners and
admins hold by default, can export them, or erase a person,
from [Settings → Privacy](../../workspace-and-billing/signing-in-and-sessions.md#privacy-requests)
on every plan.

A record's **activity log** is bounded at **5,000 logged activities per record** — a
call a day for fourteen years — after which the log dialog, the automation step and the
API refuse another entry on that record with a message saying so.

## The contacts page

The **Contacts** section is the list the rest of the CRM is built on. It lets
you:

- Browse the **list**, with Owner and Stage columns and one optional column
  per custom field, and narrow it by stage, owner (**Me** included) and the
  rest through the table's **Filters** — see
  [Filters on the Contacts list](./views.md#filters-on-the-contacts-list).
- Add a contact **by hand** with **New contact** — see
  [The contact record](./contact-record.md).
- Open a contact's **own page** to edit their profile, see where they came
  from, and read their history.
- Add **tags** and **notes**.
- Log **calls, emails, meetings and notes** against a person, and read them in
  one timeline with everything the platform captured — see
  [Activities & the timeline](./activities.md).
- Tick rows and act on all of them at once — tag them, set their owner or
  stage, add them to an email audience, export them, or remove them from this
  site; see [Bulk actions](./bulk-actions.md).
- **Export…** and **Import** — see below.

The Contacts section is part of the [CRM](#what-each-plan-includes), included from
Starter. On Free it is shown locked in the rail with the rest of the CRM; the people
your sites capture are still kept, and can be exported from
[Settings → Privacy](../../workspace-and-billing/signing-in-and-sessions.md#privacy-requests).

Under the list, a **Recent activity** card shows the newest calls, emails,
meetings and notes anyone on the team has logged against any record, each
collapsed to one row that opens to the rest. **Import**, **Export…** and
**New contact** are in the header of the Contacts card.

## Import and export

**Import** on the Contacts and Companies sections brings a file in — a
Salesforce, HubSpot, Apollo or Pipedrive export maps itself — through a dry run
that shows every match, conflict and warning and asks how each is handled, and
can be undone for seven days. See [Import contacts and companies](./import.md).
**Export…** chooses the fields, custom fields included, and the records — the
selection, the list's filter or everything. See [Export](./export.md).
Importing is part of the [CRM](#what-each-plan-includes), included from Starter.

## Segments

Group contacts into **segments** — saved filters over tags and sources, kept
from the Contacts list's filters through **Save as segment…** in the views
menu — and target them directly in
[email campaigns](../../marketing-and-automation/email-campaigns/overview.md).
A [saved view](./views.md) keeps more than a segment — every filter, the
columns and the sort — and a contacts view can be an audience in its own
right, picked beside a segment when an audience is built from a rule. An
audience built from a rule can also read a contact's owner, lifecycle stage,
company and custom fields; see
[email audiences](../../marketing-and-automation/email-campaigns/overview.md#email-lists).

## Everywhere the CRM shows up

The CRM is wired into the rest of the console rather than standing beside it.
Every place a person's record is met links into the CRM, and the CRM links
back out to the record that put the person there.

| Where | Into the CRM | Out of the CRM |
| --- | --- | --- |
| **Search** (the top bar) | Contacts by name, email, phone or company; **leads** by name or email; **companies** by name or domain; **deals** by title. Each result opens the record. The CRM groups appear only for members who may open the CRM. | — |
| **Inbox** | A submission row's **⋮ → Open contact in CRM**; with the **Site Members & Leads** section's toggle on **Leads**, a lead row's **⋮ → Open in CRM**. A member row has no CRM link. | A contact's timeline opens the submission that captured them, in the Inbox reader. |
| **Forms** | A form's page: **See the contacts this form captured in the CRM**, and the **CRM routing** card. | — |
| **Products → Orders** | An order's dialog: **View customer in CRM**. | The contact header's order count opens the orders list narrowed to the person's address; a timeline entry opens the order itself. |
| **Bookings** | Each upcoming booking's **⋮ → View in CRM**. | A timeline entry for a booking opens the Bookings page. |
| **Users** | A site user's row menu: **Open in CRM**. | A timeline entry for a sign-up opens the Users page. |
| **Dashboard** | The **Inbox** card counts the site's open leads and links to **Leads**; the **CRM at a glance** card's figures open Contacts, Deals and Tasks. The organization's **Sites** page carries **CRM at a glance** and **Tasks due** above the site grid, totaling every site and opening the [organization-level hub](#at-the-organization-level). | — |
| **Marketing** | — | The Relationship card's campaign attribution opens the campaign's page. |
| **Setup → Activity** | — | Adding, deleting or converting a contact, company, deal or lead is logged, and each entry opens the record. |

A link that arrives by a person's *address* — from an order, a booking or a
site user — opens the Contacts list asked for that address, and the list moves
straight on to the record when exactly one person matches. No match leaves the
filtered list on screen, which is the honest answer for a capture the audience
band dropped.

## Capture replies {#capture-replies}

The CRM sends [one-to-one email](./activities.md#sending-an-email) and
follows its delivery, but the reply lands in your own mailbox. To file it
on the record, forward it — or BCC your own outgoing mail — to the
workspace's capture address, `crm+…@in.aglyn.com`, shown in the **Send
email** dialog and under [CRM → Settings](./settings.md#email-capture).
The message is filed on the timeline of the contact or lead it was with, as
[Captured email](./activities.md#captured-email) describes.

If you send from an address other than the one you sign in with, such as a
Gmail send-as alias on an outbound domain, add it under
[Your sending addresses](./settings.md#your-sending-addresses) and open the
verification link it is sent. Until you do, a BCC from that address is read
as a stranger writing in and filed under the alias, not under the person you
wrote to.

## At the organization level

The **CRM** tab under **Organization** opens the same hub over **every site in
the organization at once**: the same eight sections, the same record pages,
the same bulk actions, import, saved views, reports and settings, at
`…/{organization}/crm/<section>`. A record captured on any of your sites is
listed there, and opening it edits the same record the site's own hub edits.

What differs from a site's hub:

- **A create can name the site it came from.** **New contact**, **Import**,
  **New company**, **New deal** and **Log activity** begin with an optional
  **Source site**. Leave it on
  **None** for a record that came from no site; every site sees the record
  either way, because the CRM's records belong to the whole workspace. In a
  workspace that [keeps each site's records apart](./sharing.md), the site
  decides who may see the record, so the field is required and reads **Site**.
  On **New contact**, a marketing opt-in is recorded for the site you name, or
  for every site when you name none. The pick is remembered for the session, and an organization with exactly one site never sees the field.
  The REST API takes the same answer as `consentSiteId`, which may be left out
  unless the workspace keeps its sites apart. A **task** also offers **This
  organization (no site)**, for work the organization itself owes — see
  [Organization tasks](./tasks.md#organization-tasks).
- **The cross-site facts.** The contacts list gains a **Known by** column — the
  sites that have captured each person — and a contact's page gains a **Known
  by** card listing those sites, each with the person's marketing consent
  *for that site* (opted in, opted out, or no record — never a bare
  "consented") and a link to open the person in that site's hub.
- **Reports total the organization**, not one site — the **Lead funnel**
  included, which reads every site's leads, at most 200 per site, and says so
  when a site held more.
- **Leads** are listed from every site with a **Site** column, since a lead
  belongs to the site that met the person; the per-site note about which forms
  file a lead stays on each site's own hub.
- **Every action runs here too.** A deal moves on the organization's board,
  two records **merge**, a person is **erased**, and an email is **sent** from
  a record, whether or not any site captured it. An email still leaves from
  one site — the site that captured the person, or the one you pick under
  **Send from** — because the sending address, the suppression list and a
  person's stated refusal are each a site's.
- **The organization's activity feed** (**Team → Activity**) records what is
  done here: each stage move, merge, erasure and email, and one line per
  [bulk action](./bulk-actions.md) — "Owner set on 3 deals". A site's own feed
  records what is done on that site's hub, as before.
- **Settings** are the organization's, as they always were; the **Default
  owner** card lists one picker per site.
- **The dashboard cards total the organization too.** The organization's
  **Sites** page (**Organization → Sites**) carries **CRM at a glance** and
  **Tasks due** above the site grid — every figure a total over every site,
  the tasks your own across every site — and each link opens the matching
  section of this hub. The row appears for the same readers this hub admits
  and is absent, not empty, for anyone else; it is not customizable, unlike a
  site's own dashboard.

**Who may open it:** an organization **owner, admin or editor** — a member of
the whole organization holding the *manage data* permission. A collaborator
added to particular sites is refused here, with a note pointing at the sites
they hold, because this is the one surface that reads across every site; they
open the CRM from a site they have access to instead.

### Known by {#known-by}

The **Known by** card, on a contact's page in the organization's CRM, lists every site
that has captured the person, each with their marketing consent *for that site* and a
link that opens the person in that site's hub.

Consent is shown one site at a time — opted in, opted out, or no record — because a
person agrees to hear from a particular site, never from the organization as a whole.
The card shows only which sites know the person: notes, tags, activity and figures stay
each site's own. Under a site the card is not shown, because a site's hub is that
site's view of the person.

## Who can open the CRM

Opening the CRM takes the workspace's **manage data** permission — owners,
admins and editors by default, or a custom role granting it. What a reader then
sees follows the site they have open: a record captured on one site is visible
to that site, to every site declared to be one sender with it, or to the whole
organization when the organization has chosen to share its data. A collaborator
scoped to one site sees that site's people, deals and tasks and no others. The
rule is the same in every section, so no section can show a record the reader
could not open as a contact.

Changing a record takes the same **manage data** permission. Moving a contact or a deal
between stages also takes [**Move contacts and deals between
stages**](../../workspace-and-billing/teams-and-roles/custom-roles.md#crm-move-stages-permission),
which starts from the reader's role on the site: its admins and editors by default.

### One sender, one CRM {#one-sender-one-crm}

Sites your organization has declared [one
sender](../../marketing-and-automation/email-campaigns/overview.md#consent-groups) share
one CRM: a person they have both met is one record, with one owner, one stage, one
timeline and one set of notes, and everyone who works on any of those sites sees it. A
collaborator who can open only some of a group's sites keeps seeing only the people
those sites met.

When a group changes, the records move with it — combined when sites join, copied when
a site leaves, with order totals following the site that clearly earned them. [The
contact record](./contact-record.md#when-sites-join-or-leave-a-group) says exactly how,
and the review before any change counts how many people it affects.

## Related

- [The contact record](./contact-record.md) · [Leads](./leads.md) · [Companies](./companies.md) · [Deals pipeline](./deals.md) · [Tasks & follow-ups](./tasks.md) · [Reports](./reports.md) · [Custom fields](./custom-fields.md)
- [Forms & lead capture](../forms/overview.md)
- [Email campaigns](../../marketing-and-automation/email-campaigns/overview.md)
- [Deliverability checks](../../marketing-and-automation/email-campaigns/deliverability-checks.md): which addresses would bounce, and why mail to one is not sent
- [Automations for the CRM](./automations.md)
- [CRM by AI](../../ai/crm-by-ai.md): summaries, next steps, email drafts and column matching
- [REST API — contacts](/api/resources/contacts), [companies](/api/resources/companies), [pipelines](/api/resources/pipelines), [deals](/api/resources/deals), [tasks](/api/resources/tasks) and [activities](/api/resources/activities)
