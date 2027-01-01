# Console parity in the native apps

The rule since 2026-10-07: everything you can do on the website you can do in
the app. Every console area is a native screen on iPhone, iPad, Android phone
and tablet, Mac and Windows. Only the Besigner opens in the in-app web view
(`native-architecture.md`, "Native console, Besigner-only web view"). A site's
live address, its preview, the docs, legal and What's new pages and any plain
web link open in the apps' in-app browser screen (AGL-3935): pushed onto the
stack on a phone, in the main area beside the navigation on a tablet, Mac or
Windows, with back, forward, reload and Open in browser, Copy link and Share.

Store builds and buying (the owner's decision of 2026-11-19): the App Store and Google Play builds leave out every
control that takes or starts a payment to Aglyn (choosing or switching a plan, add-ons, AI credits, Site Care, paying
an invoice, adding a card, paying for a marketplace listing, a paid starter) and show one line in its place: a "Manage
billing on the web" link on the App Store's United States storefront, otherwise a plain sentence. Debug builds keep all
of it. The switch is `StoreBilling` in AglynCore and the Kotlin core (`AGLYN_IN_APP_BILLING`, a build-time value, never
remote; `app.billing` in the screen specs). A parity sweep never "fixes" a store build's missing billing controls: they
are left out on purpose, and the billing rows below are driven in a debug build.

This is the checklist. A box is ticked only when the row's screens and actions
were driven in the running apps on the seeded local stack (Firebase emulators,
`tools/scripts/seed-native-emulator.mjs` and a real local console), on every
device of that platform tree:

- Apple (SwiftUI): iPhone and iPad in the Simulator, and the Mac app through a
  local XCUITest driver.
- Kotlin (Compose): Android phone and tablet in the emulator.

Unit tests and builds do not tick a box. The Windows desktop build shares the
Kotlin tree, but it was not driven: on Windows the rows are verified by
`desktopTest` and builds only, so a Kotlin tick covers Android phone and
tablet. When the main flow of a row was driven but a part of it was not
(because the local stack cannot host it, or no drive reached it), the box stays
ticked and the part is listed under "Not yet driven" below, so a tick never
hides it. A row or platform that was not driven is unticked and listed there
too. The owning lane ticks its own rows: `[x]` Apple · `[x]` Kotlin.

| area | console routes / plugin | lane | Apple | Kotlin |
| -- | -- | -- | -- | -- |
| Home, site switcher | `(home)`, `[orgSlug]`, `hosts`, `hosts/[host]` | leads | [x] | [x] |
| Orders, products, stock, sales | `commerce` | leads | [x] | [x] |
| POS register, readers, kiosk | `commerce` POS, `kiosk/[pluginId]` | leads | [x] | [x] |
| Redirects | `redirects` | leads | [x] | [x] |
| Commerce integrations cards | `accounting`, `shipping`, `post-purchase`, `tax-engines`, `marketing-platforms`, `fulfillment-networks`, `couriers`, `sales-channels` | next lane | [ ] | [ ] |
| Sites, pages and their versions | `hosts/[host]/screens/*` (opening a page = Besigner) | AGL-3668 | [x] | [x] |
| Components, layouts, templates | `hosts/[host]/components/*`, `layouts/*`, `templates/*` (lists native, editing = Besigner) | AGL-3668 | [x] | [x] |
| Site setup | `hosts/[host]/setup/{details,business,emails,seo,theme,tracking,integrations}`, `theme` (the theme's Advanced overrides are a raw JSON editor: not built, people are not asked to write code) | AGL-3668 | [x] | [x] |
| Content collections | `hosts/[host]/content/*` | AGL-3668 | [x] | [x] |
| Media | `hosts/[host]/media`, `[orgSlug]/media` (`video-delivery` has no console page: it is server-side only) | AGL-3668 | [x] | [x] |
| Forms and submissions | `forms` | AGL-3668 | [x] | [x] |
| Datasets and data | `data`, `[orgSlug]/data` | AGL-3668 | [x] | [x] |
| Fonts, theme presets, logic | `fonts`, `theme-presets`, `logic` | AGL-3668 | [ ] | [ ] |
| Plugin marketplace | `marketplace` (browse, listings, install, my installs and licenses native) | AGL-3668 | [ ] | [ ] |
| CRM | `crm` | AGL-3669 | [x] | [x] |
| Inbox | `inbox` | AGL-3669 | [x] | [x] |
| Emails, campaigns, funnels, texts | `email`, `marketing`, `funnels`, `sms` (email design = Besigner) | AGL-3669 | [x] | [x] |
| Sequences (internal only) | `outreach`, where the console shows it | AGL-3669 | [ ] | [ ] |
| Bookings, events calendar | `bookings`, `events-calendar` | AGL-3670 | [x] | [x] |
| Analytics | `hosts/[host]/analytics` | AGL-3670 | [x] | [x] |
| Automations | `workflows` | AGL-3670 | [x] | [x] |
| Notifications and their settings | `manage/notifications/*` | AGL-3670 | [x] | [x] |
| AI | `ai` (credits, jobs, settings) | AGL-3671 | [x] | [x] |
| Site admin | `hosts/[host]/admin/{activity,backup,danger,domain,error-pages,general,plugins,security}`, `hosts/[host]/users` | AGL-3671 | [x] | [x] |
| Workspace settings | `[orgSlug]/settings/*`, `[orgSlug]/plugins/*` | AGL-3671 | [x] | [x] |
| Team and roles | `[orgSlug]/team/*` | AGL-3671 | [x] | [x] |
| Billing and usage | `billing`, `[orgSlug]/billing/*` (paying = Stripe's hosted pages) | AGL-3671 | [x] | [x] |
| Your account | `manage/user/*`, `manage/report-issue` | AGL-3671 | [x] | [x] |
| Support | `support`, `[orgSlug]/support/*` | AGL-3671 | [x] | [x] |
| Staff | `admin/*` (staff claims only) | AGL-3667 in AGL-3671 | [ ] | [x] |
| Console chrome and account: closure notices, product-updates ask, privacy choices, Terms re-acceptance, lockdown notice, offline, sign-in records, notification sorts, picker filters, workspace URL (gap sweep) | `manage/*`, `(home)`, `(app)` layout, user menu | AGL-3671 | [ ] | [ ] |
| Workspace: member search and filters, activity filters, changes to a member, Pay now, plan quote and promotion code, invoice filters, Site Care cards, Waivers and Weglot settings, pinned sites, Start in preview (gap sweep) | `[orgSlug]/team/*`, `[orgSlug]/billing/*`, `[orgSlug]/plugins/*`, `[orgSlug]/hosts` | AGL-3671 | [ ] | [ ] |
| Domains: the workspace Domains page (search, buy, transfer in, renew, contacts, DNS, connect a site) and the site's Get a domain, Connect automatically and Verify with ChatGPT cards (gap sweep) | `domains` | AGL-3671 | [ ] | [ ] |
| Site home and admin: customize the dashboard, Site Care request, visit as the team, maintenance mode, approved image hosts, activity filters, a site account's page and its Purchases (gap sweep) | `hosts/[host]`, `hosts/[host]/admin/*`, `hosts/[host]/users` | AGL-3671 | [ ] | [ ] |
| Setup: business details on the canonical fields with slogan and tokens, favicon by URL (gap sweep) | `hosts/[host]/setup/{business,seo}` | AGL-3668 | [ ] | [ ] |
| Setup → SEO: the Ad sellers card, the site's `app-ads.txt` and `ads.txt` text (`seo.appAdsTxt`, `seo.adsTxt`; `seoAdsTxtSchema` in `host-settings-scope.tsx`) | `hosts/[host]/setup/seo` | AGL-3668 | [ ] | [ ] |
| Pages: page access and password, scheduled publish, the page's SEO card, version preview, campaigns, translations, used by, holds, presence, sorts, plan count, record-template chip, import previews (gap sweep) | `hosts/[host]/screens/*` (the view and preview routes, not the Besigner) | AGL-3668 | [ ] | [ ] |
| Content and media: authors, entry preview, traffic and activity, entry sorts, AI writing; photo links, stock photos, custom and file metadata (gap sweep) | `hosts/[host]/content/*`, `hosts/[host]/media`, `stock-photos` | AGL-3668 | [ ] | [ ] |
| Commerce: subscriptions, quote settings, registers, print jobs, 4G, the store's reader start-up screen, product fields, reservation check-in, tax service record, courier on a delivery row (gap sweep) | `commerce` and its `productEditor`, `orderDetail`, `localDeliveryRow` slots | leads | [ ] | [ ] |
| Commerce: the hardware shop (catalog, basket, terms of sale and business use, Check out on Stripe's page, Your orders, return request) and Card readers to set up (choose the store, mark set up), under Products › Point of sale (AGL-4038) | `commerce` (`/api/commerce/pos-hardware`) | leads | [x] | [x] |
| Commerce: a line's design and other records on an order (title, summary, preview picture under the line, from `lineItems[].extensions`) and the `orderLine` zone under each line (`order-detail-dialog.component.tsx`, `order-zones.ts`); the cart's design summary is on the site, not the console | `commerce` (AGL-4289) | AGL-4289 | [ ] | [ ] |
| Content: event collections. The collection's Publishes as offers Event and Sports event (the generated `contentSchemaType` already lists both); an entry of one gets the Event card (start and end date and time, time zone, status, venue and address defaulting to Business details, prices with currency, registration link) written as the entry's `event` map (`entry-event-fields.component.tsx`, `entry-detail-page.component.tsx`, `collection-event.ts`) | `hosts/[host]/content/*` | AGL-4292 | [ ] | [ ] |
| Content: an entry's Share image card (picture and description, written as `shareImage` and `shareImageAlt`; blank shares the cover) beside its Cover image (`entry-detail-page.component.tsx`, `entry-cover-image-field.component.tsx`) | `hosts/[host]/content/*` | AGL-4292 | [ ] | [ ] |
| Content: a collection's own entry fields. Collection settings › Entry fields (label, name filled in from the label and fixed once saved, type: Text, Number, Date, Link or Image; add, remove, Save fields), written as the collection's `fields` list; each entry gets an Entry fields card (one input per field, a library picker for Image, the `{{entry.<name>}}` token under each) written as the entry's `fields` map, one key per declared field, deleted when left empty (`collection-fields-editor.component.tsx`, `entry-custom-fields.component.tsx`, `collection-entries-page.component.tsx`, `entry-detail-page.component.tsx`, `collection-fields.ts`). The Collection Entries block's Sort by is in the Besigner, so it has no native half | `hosts/[host]/content/*` | AGL-4292 | [ ] | [ ] |
| Marketing: the announcement bar follows the next event (Follow the next event picker of event collections, event-field buttons that add `{{next.<collection>.<field>}}`, When nothing is coming up: other text and link or hide, written as `nextEventCollection`, `noEventText`, `noEventHref`), and its Background and Text color use the color picker with the site's theme colors; the same fields on a scheduled bar overlay (`announcement-bar-fields.component.tsx`, `announcement-bar-card.component.tsx`, `host-overlays-card.component.tsx`) | `hosts/[host]/marketing?section=overlays` | AGL-4292 | [ ] | [ ] |
| Waivers (gap sweep) | `waivers` | leads | [ ] | [ ] |
| Phone (AGL-4251, behind `release_phone`): Inbox (threads, read, reply, New text, saved replies, archive), Calls (log, voicemail transcripts, Call from the business number by ringing the member's cell), Setup (find and buy a number, release, texting registration, move a number in), Settings (hours, forwarding, voicemail, missed-call text, saved replies). Web landed first; the native half follows in its own slice, with calls ringing IN the apps (Twilio Voice SDK, CallKit and PushKit on iPhone, iPad and Mac, ConnectionService on Android, VoIP push in the shared push code), which the web cannot do | `phone` (`[orgSlug]/phone/*`) | AGL-4251 | [ ] | [ ] |
| CRM: bulk actions, saved views, merge, files, sharing, pipelines, calendar and snooze, reports, rules, templates, call, and the record zones (gap sweep) | `crm` | AGL-3669 | [ ] | [ ] |
| CRM: a call's or a meeting's recording and transcript on an activity — upload into CRM / Calls (private, with the "everyone knew it was being recorded" answer), choose from the library, play with speed and download on every timeline, load a .txt transcript (`activity-recording.tsx`, `log-activity-dialog.tsx`, `activity-list.tsx`, `ensure-folder-path` on `/api/media/folders`) | `crm` | AGL-3669 | [ ] | [ ] |
| CRM: one call or meeting names several people — **Also on the call** on Log/Edit activity (chips, up to 10), the call listed on every participant's timeline (org-wide readers), "N on the call" chip on the row (`activity-link-fields.tsx`, `log-activity-dialog.tsx`, `activity-queries.ts` `useActivityWindow`, `activity-list.tsx`) | `crm` | AGL-4258 | [ ] | [ ] |
| Inbox, emails and campaigns: door notices, campaigns section, rule audiences, template detail and report, domains, consent groups, workspace rollups, campaign report (gap sweep) | `inbox`, `email`, `marketing` | AGL-3669 | [ ] | [ ] |
| Forms, bookings, events, redirects, automations: form settings, metrics and preview, page import and export, test a path, element picker (gap sweep) | `forms`, `bookings`, `events-calendar`, `redirects`, `workflows` | AGL-3668 | [ ] | [ ] |
| Events calendar v2: event categories and their colors, an event's categories, repeats and skipped dates, its ticket link; a stay's search page (behind `release_events_calendar_v2`) | `events-calendar`, `commerce` (`reservations-card.component.tsx`) | AGL-4252 | [ ] | [ ] |
| Integrations: help desks card, every Zapier event (gap sweep) | `help-desks`, `zapier` | AGL-3668 | [ ] | [ ] |
| AI in every plugin zone and the Assist dock (gap sweep) | `ai` zones on themes, sites, media, CRM, email, automations, funnels, logic, products, marketing; Assist | AGL-3671 | [ ] | [ ] |
| AI chat on the published site: its settings card (on/off, greeting, suggested questions, opening message, what it may do, pages, button side, monthly cap, hand-off), this month's figures and the visitors' conversations with their hand-offs (`hostSettings` widget `ai-site-chat-settings`; `/api/ai/site-chat/settings`, `/api/ai/site-chat/conversations`). Web only for now: behind `release_ai_site_chat`, off for every workspace; the native screens follow once a first site runs it | `ai` (AGL-4250) | AGL-4250 | [ ] | [ ] |
| Create site's "Do you charge sales tax?" (No, A fixed rate, Stripe Tax; nothing chosen; optional): the `hostCreateQuestions` zone and commerce's `new-store-tax-question.component.tsx`, sent as `answers` to `/api/hosts/create` and saved by commerce's `core.site-create-answers` handler. Native: the same zone in the apps' Create site (`CreateQuestionsZone` in plugin-host, `CreateSiteSheet` / `CreateSiteDialog`) and commerce's `NewStoreTaxQuestion` widget; built and unit-tested, not yet driven | `commerce` (AGL-4061) | AGL-4061 | [x] | [x] |
| Staff: plugin staff cards, AI usage columns, build for a client (gap sweep) | `admin/*` slots, `[orgSlug]/client-build` | AGL-3667 in AGL-3671 | [ ] | [ ] |
| Staff: Change proposal on a standing upgrade proposal, saved with no email to the owner (`action: "revise"`); the native staff org and site screens have Ask to upgrade and Withdraw only | `components/staff-org-upgrade-proposal.component.tsx`, `/api/admin/org-upgrade-proposal` | AGL-4278 | [ ] | [ ] |
| Sample data on a new site: the site home's Sample data banner with Remove sample data (`site.manage`), and the Sample chip on every list that holds samples: orders, quotes, invoices, returns, discounts, stock movements, categories, reviews, contacts, companies, leads, deals, tasks, Inbox messages, forms, bookings, automations, logic variables and functions, email designs, lists, campaigns, campaign emails, bars, A/B tests, datasets, funnels, events, redirects, waivers and rewards members (`sample-data-banner.component.tsx`, `/api/hosts/sample-data`, and each plugin's list component). Saving a sample in the apps should clear its `sample` marker, as the console does. The records themselves arrive in the apps already; only the banner, its Remove action, the chips and the marker clearing are missing | `hosts/[host]`, `commerce`, `crm`, `inbox`, `forms`, `bookings`, `workflows`, `logic`, `email`, `marketing`, `data`, `funnels`, `events-calendar`, `redirects`, `waivers`, `loyalty` | AGL-4285 | [ ] | [ ] |
| Design Studio (marketplace plugin): the site's Design Studio page, a list of design templates and the template editor (views with print size and artwork, zones placed by dragging, show-when by option or add-on, palettes, logo-rights setting), kept in plugin storage; a realm bundle's console page has no native host yet | `libs/plugins/design-studio/src/lib/components/console/templates-page.tsx`, `template-editor.tsx` | AGL-4288 | [ ] | [ ] |
| Design Studio template editor, colorways and outline: a view's **Artwork changes with** (one product option, an artwork file per choice) and a text or number zone's **The shopper also picks an outline color** switch; rides the editor row above | `libs/plugins/design-studio/src/lib/components/console/template-editor.tsx` | AGL-4301 | [ ] | [ ] |
| Design Studio template editor, placement and lettering: a zone's **And only** second condition, **Its spot** moving with a choice (a spot dragged per value), **Its words** repeating another zone, **Print in capitals**, **Letter size**, a logo zone's **Take SVG files only**, and the Settings tab's **Narrow words to** and **Fonts** table (label, words and numbers size, never narrow); rides the editor row above | `libs/plugins/design-studio/src/lib/components/console/template-editor.tsx` | AGL-4333 | [ ] | [ ] |
| Design Studio template editor, any color and saved names: under a zone's palette, **Shoppers may also pick any other color** (`anyColor`), and the Settings tab's **Name saved designs by** (`savedName`, up to six product choices and zones in order); a save from an app keeps both fields, and any other setting it has no editor for (AGL-4354); rides the editor row above | `libs/plugins/design-studio/src/lib/components/console/template-editor.tsx`, `libs/plugins/design-studio/src/lib/model/template.ts` | AGL-4345 | [ ] | [ ] |
| Design Studio template editor, CMYK: at the top of the Colors tab, **We print in CMYK** with the standard or the shop's own ICC profile (read on the device into a small table; the file is not kept), and a **CMYK** field on each palette color; a save from an app keeps `printColors` and a color's `cmyk` (AGL-4354); rides the editor row above | `libs/plugins/design-studio/src/lib/components/console/template-editor.tsx`, `libs/plugins/design-studio/src/lib/model/print-color.ts`, `libs/plugins/design-studio/src/lib/model/icc-profile.ts` | AGL-4350 | [ ] | [ ] |
| Design Studio **Saved designs** tab: every design shoppers saved or added to a cart, newest first, with search, Added to a cart and Ordered marks, Open (the order line's design dialog and print pack) and Delete after a question (none on an ordered design) | `libs/plugins/design-studio/src/lib/components/console/saved-designs-list.tsx`, `design-dialog.tsx`, `design-pack.ts` | AGL-4352 | [ ] | [ ] |
| Product editor **Add-ons**: a choice's **Picked to start** switch, and the product page opening with those choices picked | `libs/plugins/commerce/src/lib/components/console/product-add-ons-fields.component.tsx` | AGL-4335 | [ ] | [ ] |
| Design Studio order line: under an order line that carries a design, its picture and summary, Open design (picture, summary, logo-rights confirmation) and Download print pack (ZIP built on the device: an SVG per view at print size, PNG previews, the customer's files, font files, README); a realm bundle's console widget has no native host yet | `libs/plugins/design-studio/src/lib/components/console/order-line.tsx` | AGL-4288 | [ ] | [ ] |
| Pages: Open live page on a page in preview (or a site in preview or maintenance) enters the site as the team, through `SiteVisit.teamLink` with the page's path, so a custom domain shows the page and not its 404; both apps open the plain address today | `apps/console/utils/open-live-page.ts`, `hosts/[host]/screens/page.tsx` | AGL-4356 | [ ] | [ ] |

### Driven, 2026-10-16 to 2026-10-18

"All five" is iPhone and iPad (Simulator), Mac (XCUITest), Android phone and
Android tablet (emulator), each against the seeded local stack. The lanes are
the smoke test (AGL-3851: apple-smoke, android-smoke), the POS cards lane, the
two design lanes and the AGL-3841 commerce lane. A pull request named here
carries a fix the drive found, or its body records the drive.

| area | driven on | by |
| -- | -- | -- |
| Home, site switcher | all five | apple-smoke (25 Home quick actions on iPhone; #1677 on Mac; #1745 Home site card), android-smoke |
| Orders, products, stock, sales | all five | AGL-3841 lane (iPhone, iPad, Android phone and tablet), apple-smoke on Mac (create, edit, duplicate, delete), android-smoke (#1684 delete closes the detail), android-design (#1741 product form) |
| POS register, readers, kiosk | all five | POS cards lane (#1664: typed card 4242, decline, 3-D Secure, cash, smart and Bluetooth readers, readers screen), apple-smoke (register, cash, refund, receipt on iPhone; kiosk pairing #1748), apple-design (#1745 iPad cash sale, receipt and printers; Mac printers), android-smoke (POS phone and tablet walks), android-design (#1737 printers, #1719 photos, #1750 shift reports and the return dialog) |
| Redirects | all five | apple-smoke (#1677 delete on Mac), android-smoke |
| Commerce integrations cards | Mac, Android phone and tablet (opening the list only) | apple-smoke, android-smoke (#1688: a card shows only where its console card draws) |
| Sites, pages and their versions | all five | apple-smoke (#1721 iPhone delete; Besigner edit, save and publish on iPhone, iPad and Mac), apple-design (#1716 Pages tree on iPad), android-smoke (#1715 Besigner on the phone), android-design (#1710 Pages tree on phone and tablet) |
| Components, layouts, templates | all five | apple-smoke, android-smoke (new, duplicate, save as template, publish to marketplace refusal, #1684) |
| Site setup | all five | apple-smoke, android-smoke (Theme library, #1688) |
| Content collections | all five | apple-smoke, android-smoke (new, publish, unpublish, delete, #1684 phone banners) |
| Media | all five | apple-smoke (Mac grid and detail), android-smoke (upload, edit image, delete) |
| Forms and submissions | all five | apple-smoke, android-smoke |
| Datasets and data | all five | apple-smoke, android-smoke (records add, edit, delete; dataset delete copy, #1688) |
| Fonts, theme presets, logic | all five (logic) | apple-smoke, android-smoke (variables, functions, reference health) |
| Plugin marketplace | Mac (Browse, empty), Android phone and tablet (Browse, Installed, Licenses, Publish hub) | apple-smoke, android-smoke |
| CRM | all five | apple-smoke (contact create, edit, remove on Mac), android-smoke (#1688 deal stages), android-design (#1741 record header) |
| Inbox | all five | apple-smoke, android-smoke |
| Emails, campaigns, funnels, texts | all five | apple-smoke (#1677 funnel delete), android-smoke (#1688 and #1739 email states) |
| Sequences (internal only) | none recorded | |
| Bookings, events calendar | all five | apple-smoke (Mac week calendar, event create), apple-design (#1745 iPad Bookings), android-smoke (check in, Upcoming default, #1684) |
| Analytics | all five | apple-smoke (#1677), android-smoke (#1688, #1739 referrers) |
| Automations | all five | apple-smoke, apple-design (iPhone workflow quota), android-smoke |
| Notifications and their settings | all five | apple-smoke (#1685 every seeded notification opens its screen; #1744 AI job links), apple-design (sound picker on iPhone, #1713), android-smoke (deep links, #1738 AI job links), android-design (sound picker on phone and tablet, #1707) |
| AI | all five (jobs and job links) | apple-smoke (#1744), android-smoke (#1738) |
| Site admin | all five | apple-smoke (#1677 Site activity), android-smoke |
| Workspace settings | all five | apple-smoke, android-smoke |
| Team and roles | all five | apple-smoke, android-smoke (invite sent, revoke), android-design (#1746 activity in words) |
| Billing and usage | all five | apple-smoke, android-smoke |
| Your account | all five | apple-smoke, android-smoke (support ticket opened, close account screen), android-design (#1750 profile photo) |
| Support | all five | apple-smoke, android-smoke |
| Staff | Android phone and tablet | android-smoke (the staff pages in the phone and tablet walks) |

Light and dark: the design lanes walked both apps in light and dark (#1745 on
the Mac; #1741 and #1750 on Android phone and tablet). Late polish from
the store screenshot shoot is in #1754, which was open when this was written.

## Sign in, sign up and first run (AGL-3819, AGL-3816)

The apps are a direct alternative to the web app before sign-in too: every
door of the console's `(auth)` pages, through the console's own routes in the
console's order, with the same server checks (`beforeSignupCreate`, the abuse
and fraud checks, the signups lockdown). The Kotlin column records the
Android phone and tablet drives; the Windows desktop build shares the code and
was not driven. A row the desktop answers through the console hand-off says
so. Rows that need a real account with a provider, or a real device, are
unticked until someone drives them; "Not yet driven" says what each needs.

| door | console routes | Apple | Kotlin |
| -- | -- | -- | -- |
| Sign in with email and password, retrying with the primary address when the typed one is a confirmed secondary | `/signin`, `/api/auth/resolve-identifier` | [x] | [x] |
| Sign up: name, workspace name (`signupOrgNameField`), email, password; the Terms of Service and Privacy Policy agreement and its acceptance record; the product-updates opt-in | `/signup`, `/api/auth/legal-acceptance`, `/api/auth/acquisition`, `/api/auth/marketing-consent` | [x] | [x] |
| The plan and campaign a sign-up link carries (`aglyn://signup?plan=…`, the console's `/signup?plan=…`), kept on the account and landing the new workspace on billing | `/signup`, `users/{uid}.onboardingPlanIntent`, `users/{uid}.signupCampaign` | [ ] | [ ] |
| The signups-paused notice | `/api/lockdown-status?feature=signups` | [ ] | [ ] |
| Email verification: sent on arrival, resend, re-checked every few seconds and on return, "I’ve verified — continue", and the emailed link confirming in the app | `/verify-email`, `/api/auth/send-verification` | [x] | [x] |
| First verified session: the workspace the sign-up named created once, the AGL-1523 notice with "Create it now", and "Create an organization" | the `(home)` chooser, `/api/orgs/create` | [x] | [x] |
| Account recovery and choosing a new password from the emailed link | `/account-recovery`, `/reset-password`, `/api/auth/send-password-reset` | [x] | [x] |
| Passkey sign-in (shown once the build has a relying party) | `/api/auth/passkeys/signin/*` | [ ] | [ ] |
| Continue with Google, sign in and sign up; a new person goes through the agreement and the workspace step (AGL-1415, AGL-1497) | `/signin`, `/signup` | [ ] | [ ] |
| Sign in with Apple, sign in and sign up (App Store guideline 4.8) | `apple.com` through `accounts:signInWithIdp` | [ ] | n/a |
| Single sign-on, through the console in the system auth session and a one-time hand-off back to the app; an address on an SSO domain is routed there from the email field and signs in as its tenant account | `/sso`, `/api/auth/sso-lookup`, `/api/auth/sso-jit`, `/auth/native`, `/api/auth/native-handoff/*` | [ ] | [x] |
| Desktop (Windows) sign in and sign up through the console and the same hand-off, with console-minted App Check tokens for the signed-in session | `/signin`, `/signup`, `/auth/native`, `/api/auth/native-app-check` | n/a | [ ] |
| The workspace switcher pages past 50 workspaces ("Load more workspaces") | `use-org-scope` `loadMoreOrgs` | [ ] | [ ] |
| Workspace invites: the invite email opens the app, and pending invites are answered from the empty workspace list (an existing member's arrive as notifications) | `/api/orgs/invites?mine=1`, `/api/orgs/invites` | [ ] | [ ] |

Driven: email sign-in on all five, and a wrong password, session restore on
relaunch and the single sign-on sheet opened and canceled on iPhone
(apple-smoke, android-smoke); sign-up with the agreement, verification and the
held workspace on the Mac, and Create an organization on iPhone, where the new
workspace now shows at once (#1749); on the Android tablet, single sign-on
against an emulator tenant and a test identity provider, the hand-off back to
the app (fixed in #1714), then sign-out and an email sign-in in the same run.
The 2026-10-18 release summary records sign-up and recovery as driven on every
platform. Aglyn POS was signed in and used on all five (#1664).

## Not yet driven

Unticked rows and platforms, and what each needs:

- Commerce integrations cards (Apple, Kotlin): only the Connected services list
  was opened (Mac, Android phone and tablet). The seeded stack connects none of
  these services, so after #1688 only Review platforms and Sales channels show,
  and only those two were opened (Android). The accounting, shipping,
  post-purchase, tax service, fulfillment network and courier cards were not
  opened on any device. The seed now connects every one of these services on
  `mobile-demo-site`, in test mode where the service has one
  (`tools/scripts/seed-native/integrations.mjs`): every plugin card on the
  store's settings pages, the store's own ShipStation and ShippingEasy cards
  (Shipping & delivery) and the site's Email platforms card (Mailchimp). A
  console served by `serve-emulated` holds each plugin's published local
  sealing key and offers each service with placeholder or sandbox settings
  (`tools/scripts/lib/emulated-env.mjs`), so every card draws there and is
  ready to drive. Payments is not seeded: the register's card readers and
  Tap to Pay charge the account on the owner's profile, so it has to be a
  real Stripe TEST account, made once with Set up payments on a console that
  holds the Stripe test key; the seed prints which account the profile
  names.
- Plugin marketplace (Apple, Kotlin): the seed has no marketplace listings, so
  Browse was empty wherever it was opened (Mac, Android phone and tablet). A
  listing's page, install, purchase and update, and the seller panel, were not
  driven. Installed, Licenses and the Publish hub were opened on Android, and a
  component's publish to the marketplace showed the publisher-profile refusal.
  No record names the marketplace on iPhone or iPad. It needs a seeded
  listing.
- Fonts, theme presets, logic (Apple, Kotlin): logic was driven on all five; no
  drive record names the Fonts or Theme presets screens.
- Sequences (Apple, Kotlin): no drive record names the Sequences screens.
- Staff (Apple): the way in (the account menu's Staff console row, the
  iPhone account sheet and the rail's shield) and Overview, Workspaces, a
  workspace, People, a person and Support tickets were driven on iPhone, iPad
  and Mac on 2026-11-15; the other staff pages were not. The whole section was
  driven on the Android phone and tablet.
- Sign-up link with a plan and campaign (Apple, Kotlin): not driven.
- Signups-paused notice (Apple, Kotlin): not driven; it needs the signups
  lockdown turned on in the local stack.
- Passkey sign-in (Apple, Kotlin): not driven; it needs a build with a relying
  party and a real device that holds a passkey.
- Continue with Google (Apple, Kotlin): not driven; the local stack has no
  Google provider (#1705). It needs a real Google account on a signed build.
- Sign in with Apple (Apple): not driven; it needs a real Apple Account on a
  signed build and a real device.
- Single sign-on (Apple): on the iPhone Simulator the sheet opened and was
  canceled, and a full SSO sign-in in the app was made once on a real iPhone in
  production after #1714 shipped. It was not driven on iPad or Mac, and the
  routing from the email field was not recorded. The production sign-in from
  iPhone Safari that must leave exactly one device row is AGL-3843 (real
  device).
- Desktop (Windows) sign in and sign up (Kotlin): not driven; `desktopTest` and
  builds only.
- Workspace switcher past 50 workspaces (Apple, Kotlin): not driven.
- Workspace invites (Apple, Kotlin): sending an invite was driven on Android
  (Team); the invite email opening the app and answering a pending invite from
  the empty workspace list were not driven on either platform.

Parts of ticked rows that no drive reached:

- POS register: Tap to Pay takes no tap in a Simulator or emulator (an iPad has
  no Tap to Pay, the Android emulator has no NFC), so it needs a real device.
  Offline cash sales, the customer display, gift cards, store credit, a room
  charge, the QR payment page itself and the delivery-app queue (no delivery
  service is connected on the seeded stack) were not driven. Fast typing in
  the Mac card fields is recorded as owed (#1664). The customer lookup was
  driven on Android (#1741), and the shift X and Z reports only on the Android
  phone (#1751 on Apple was built and unit-tested). Receipt printers were not
  driven on iPhone.
- Media: Undo after a delete could not restore, because the Storage emulator
  has no object restore. It needs a real Storage bucket.
- Emails, campaigns, funnels, texts: the local stack has no text provider, so
  Customer texts showed only its not-set-up notice, and a receipt sent by text
  was not driven.
- Notifications: on Apple the sound pick and a Simulator push were checked; on
  Android the picker and its nine channels were, but no push reached the
  emulator (the debug build receives no FCM, #1707). A real push playing the
  picked sound has not been confirmed on a device yet. Push delivery itself
  was confirmed on a real iPhone and Mac in production. Android push on a real
  device is AGL-3852.
- AI: Create with AI (AGL-3854) was driven on Android only; no record shows it
  on iPhone, iPad or Mac.
- Billing and usage: no drive record shows Stripe's hosted Checkout or Customer
  Portal opened from the apps.
- Sign in with email: the retry with the primary address, when the typed one
  is a confirmed secondary, was not recorded.
- Sign up: on the iPhone and iPad Simulators, the lane notes record the
  Simulator's AutoFill strong-password cover blocking the sign-up form; the
  lane tables record sign-up on the Mac. The emailed verification link and the
  emailed reset-password link opening the app, and the AGL-1523 notice, were
  not recorded on either platform.

## Gap sweep (2026-11-16)

Everything on the web is in the apps except the Besigner. A sweep of every
console route, every plugin's tabs, settings cards and widget slots, and every
staff page, against both native trees and the shared screen specs, found the
console features below with no native counterpart, or only part of one. Each is
missing on both platforms unless it says "part". The ticked area rows above were
driven for what they named; what they did not name is listed here, under the
unticked "(gap sweep)" rows of the checklist, and a row is ticked when its last
item is built and driven. Rows 44, 45 and 49 above and the staff pages
`admin/hardware-orders` and `admin/reader-start-up-screen` keep their own lists.
Not counted as gaps: the Besigner and its slots (`besignerToolbar`,
`besignerInspector`, `besignerInteractions`, `besignerFunctions`,
`besignerPageProperties`) and the Assist edit card that works on the canvas;
calculator, music, lightbox and mui, which are page elements with no console
page; video-delivery, which is server-side only.

| row | what the console has that the apps lack (console source) |
| -- | -- |
| Console chrome and account | What deleting a workspace or closing an account will change (`closure-notices.component.tsx`, `/api/closure-notices`); the product-updates ask for existing accounts (`marketing-consent-prompt.component.tsx`); Your Privacy Choices (`user-menu.component.tsx`, `consent-banner-ui.tsx`); the Terms re-acceptance banner (`legal-reacceptance-banner.component.tsx`); the platform lockdown notice and the 423 answers (`platform-lockdown-gate.component.tsx`); the offline indicator (`offline-indicator.component.tsx`); Sign-in records (`account-identities-card.component.tsx`, `/api/auth/staff-self-check`); notification sorts (`notification-filters.ts`); part: the workspace picker's Plan and Role filters and "Create your first site" (`workspace-list.ts`, `(home)/page.tsx`); the workspace URL field when creating a workspace (`create-org-dialog.component.tsx`) |
| Workspace | Members search, filters and sort (`org-members-card.component.tsx`, `org-member-list-query.ts`); part: activity filters and facets (`org-activity-card.component.tsx`); "Changes to this member" (`team/[uid]/page.tsx`); the AI credits column on members (`orgMembersListColumn`); part: Pay now on an open invoice (`/api/billing/pay-invoice`); invoice filters; part: the plan quote before checkout with tax, add-ons, cadence and a promotion code (`billing-plan-quote.component.tsx`); the Site Care statement and projects cards (`site-care-billing-card.component.tsx`, `site-care-projects-billing-card.component.tsx`); the Waivers and Weglot plugin settings forms (`plugin-config-card.component.tsx`; the native contracts generator emits AI, Commerce and Bookings only); pin a site and the Created filter (`hosts/page.tsx`, `pinnedHosts`, `site-list-query.ts`); part: the site count beside Create site; "Start in preview" when creating a site (`start-in-preview-switch.component.tsx`) |
| Domains | The plugin has no native package (`libs/plugins/domains/src/lib/native-nav.ts`). The workspace Domains page (`domains-page.component.tsx`): search and buy (`domain-search.component.tsx`, `purchase-dialog.component.tsx`), transfer in (`transfer-in-dialog.component.tsx`), a bought name's auto-renew, renew, transfer out, disconnect and reconnect (`bought-domain-panel.component.tsx`), registrant contact (`registrant-contact-section.component.tsx`), DNS records and nameservers (`dns-records-section.component.tsx`), connect a site (`connect-site-dialog.component.tsx`); on a site, the `hostDomain` buy card, `hostDomainConnect` Connect automatically and the `hostVerification` Verify with ChatGPT card |
| Site home and admin | Customize the site dashboard (`dashboard-widget-prefs.context.tsx`, `dashboardWidgets`); the Site Care request button; part: Visit site entering as the team while the site is in preview or maintenance (`site-visit-button.component.tsx`); the maintenance mode switch (`error-screens-card.component.tsx`); Approved image hosts (`site-security-cards.component.tsx`); part: site activity filters, search and paging (`host-activity-table.component.tsx`); part: a site account's page, with suspend, reactivate, reset or set password and addresses, and the list's filters and search (`site-member-drawer.component.tsx`, `/api/membership/admin-password`), and the commerce Purchases card in its `siteMember` slot; part: the AI credits columns in `hostMembers`; the Traffic card's Top pages list and Top page tile naming each page, product and post (`host-analytics-card.component.tsx`, AGL-4253; the apps' Pages table already does) |
| Setup | Business details: the apps save the copies in `business.supportEmail` and `business.address`, and the console's own fields are `seo.entity.email` and `seo.entity.address` (`business-details.ts`), so the apps must move to them; the slogan and the "What your pages can use" list (`host-settings-scope.tsx`); part: a favicon by URL (`favicon-card.component.tsx`) |
| Pages | On a page's view page (`(editor)/…/screens/[screenId]/versions/[versionId]/view`): Access (public, unlisted, password, members only) and its per-page preview, scheduled publish and unpublish (`publishSchedule`), the page's SEO card with the page check and the AI `seoFields` zone, the campaigns it belongs to, review holds (`/api/hosts/page-holds`), part: Used by for a page, previewing a version; on the Pages list: "Start in preview", translations (`localeVariants`), who else is here (`/api/presence/summary`, also on layouts, components, templates and site emails), part: sort by column and reorder, the plan count, the data plugin's `hostScreenRow` chip; the Raw JSON card (page and entry); the email and form previews in the site import wizard (`sitePackageItemPreview`) |
| Content and media | Authors: list, new and edit (`collection-entries-page.component.tsx`); an entry's preview link (`/api/content/preview-link`), traffic and activity cards, Write and Improve with AI (`entry-detail-page.component.tsx`); part: entry sorts; photo links (`photo-link-dialog.component.tsx`, `/api/media/photo-links`); the Stock photos tab of the media picker (`media-picker-dialog.component.tsx`, `/api/media/stock-photos`); custom metadata and the file's own info with Remove location (`media-library.component.tsx`, `media-file-info.component.tsx`); the video-uploads-paused chip |
| Commerce | Subscriptions (`subscriptions-card.component.tsx`, `subscription-detail-dialog.component.tsx`); quote settings (`quote-settings-card.component.tsx`); registers: create and remove (`registers-card.component.tsx`); recent print jobs and Cancel (`register-hardware-card.component.tsx`); readers' 4G (`pos-cellular-control.component.tsx`); the store's reader start-up screen (`pos-reader-splash-setting.component.tsx`); part: the product's register, kiosk, online and hardware SKU fields (`product-register-fields.component.tsx`, `product-kiosk-offer-field.component.tsx`); variant picture cards and the free mockup (`product-builder-fields.component.tsx`); a reservation resource's check-in per guest (`reservations-card.component.tsx`); the `productEditor` zone and its shipping, tax code, shopping channel, print-on-demand and AI fields (`product-zones.ts`); the tax service record on an order (`order-tax-record.component.tsx`); part: Send a courier on a delivery row (`localDeliveryRow`); the product editor's Page views (14 days) card for the product's own address (`product-traffic-card.component.tsx`, AGL-4253) |
| Waivers | The Waivers page (`libs/plugins/waivers/src/lib/native-nav.ts`): waivers and their editor, signatures with search, export, void and PDF, sign at the window, a paper waiver, the share link (`waivers-list-card.component.tsx`, `signatures-card.component.tsx`, `waiver-editor.component.tsx`). Only the check-in chip is native |
| CRM | Bulk actions on every list (`*-bulk-bar.tsx`); saved views and columns (`crm-views-control.tsx`, `crm-column-menu.tsx`); the source filter; part: import and export from a list (`crm-transfer-buttons.tsx`); duplicates and merge (`contact-merge-dialog.tsx`); erase a person (`erase-person-action.tsx`); files (`record-files-card.tsx`); sharing (`record-sharing-card.tsx`, `share-records-dialog.tsx`); known by (`contact-known-by-card.tsx`); part: associations and the capture timeline; call and log the call (`crm-call-actions.tsx`); add to an email list; part: Send email's templates, insert menu, deliverability and email state (`crm-email-template-tools.tsx`, `crm-send-email-dialog.tsx`); a lead's campaigns and history; deal products (`deal-products-card.tsx`); pipelines and stages (`pipelines-dialog.tsx`); the tasks calendar and snooze; recent activity; part: reports (trend, conversion by source, forecast, export); part: picklist values; assignment rules, sharing rules, email templates and snippets, the capture address, sending addresses, recipes (`settings-section.tsx`); the `crmRecordBooking`, `crmRecordAttribution` and `formContactFields` slots |
| Inbox, emails and campaigns | The Inbox's door notices (`visitor-door-notices.component.tsx`) and its `inboxCampaigns` section; part: rule-based audiences (`dynamic-list-rule-fields.tsx`); part: a topic's detail; a template's detail, preview, report and recipients (`email-template-detail.tsx`); part: adding and removing a sending domain (`sending-domains-card.tsx`); consent groups (`consent-groups-card.tsx`); part: the workspace's sending, suppressions and templates across sites; part: the campaign report, its edit extras and the conversions filter (`campaign-detail-card.tsx`, `campaign-reach-sections.tsx`, `campaign-edit-drawer.tsx`, `campaign-conversions-card.tsx`) |
| Forms, bookings, events, redirects, automations | A form's sign-up, quote and confirmation settings (`form-detail-card.tsx`), part: its metrics, and Preview; part: export on the Bookings page and import and export on the Events and Redirects pages; Test a path and part: the redirects quota (`redirects-console-page.tsx`); part: pick an element instead of typing a selector (`element-picker-dialog.component.tsx`) |
| Events calendar v2 | The Categories card (`event-v2-fields.tsx`: add, edit, color, order, delete) and, in the event editor, the category chips, Repeats (daily, weekly on chosen days, monthly; every N; ends never, on a date or after N times; skip dates) and Tickets (a store product or a booking service, button label); a stay's Page on your site (`reservations-card.component.tsx`). The native editors write through the generated `eventWrite`, which leaves all of these as stored, so editing an event in the apps never drops its series, categories or ticket |
| Integrations | The help desks card (`libs/plugins/help-desks`, no native package); part: a Zap's full event list (`zapier-card.component.tsx`); the Connected store apps card, apps linked through the WooCommerce connector with Disconnect (`woo-connections-card.component.tsx`, `/api/commerce/woo-connections`). Not a gap: the approval page an app opens in the browser (`/oauth/woocommerce`) |
| AI | The AI plugin's widgets in `hostTheme`, `hostFirstRun` (part), `orgSites`, `mediaLibrary`, `recordInsights`, `recordEmail`, `importMapping`, `hostEmailTemplates`, `hostAutomations`, `orgAutomations`, `automationEditor`, `automationRun`, `funnelInsight`, `hostLogic`, `logicFunctionEditor`, `logicReferenceIssue`, `experimentVariants`, `experimentResult`, `hostOverlays`, `overlayEditor`, `hostCampaigns`, `marketingInsights`, and part: `productsHub` and `productsCreate` (`libs/plugins/ai/src/lib/plugin.ts`); part: the Assist dock's build and page-change cards, answer feedback, model choice and jobs drawer (`assist-panel.component.tsx`); part: the top bar's AI jobs indicator |
| Staff | The `adminOrgDetail` cards (marketing's email campaigns, workflows' organization automations) and `staffSite` automations card; part: the AI columns of the usage table (`staffOrgUsageColumn`); Build for a client: the comp plan on create and the one-screen build (`client-build-screen.component.tsx`, `/api/admin/client-build`) |
| Custom contracts (AGL-4233) | Staff: the Contract rates card on an organization, its rate card, contracted amounts, usage billing switch and monthly ceiling, saved and removed through `/api/admin/enterprise-contract` (`staff-org-contract-card.component.tsx`); the optional `contract` body on `/api/admin/enterprise-billing`. Workspace: on a Custom workspace with a rate card, Billing → Add-ons sells sites, team seats, collaborators, datasets, POS registers and AI credit blocks at the contract's rates, and an invoice-paid contract's confirm says the amount joins the next invoice (`billing-addons-card.component.tsx`: `onNextInvoice` on the preview, `contract.billsOnNextInvoice` on `get`, AI blocks sold on Custom through `aiAddonOffer(plan, entry)`) |

## Staff gaps (AGL-3667)

The audit of every page under the console `admin/*` route and the plugin staff
pages that render at `/admin/{id}` (`apps/console/app/(app)/admin`,
`constants/admin-nav-tabs.ts`, the `staffPages` of the AI and marketplace
plugins), against `libs/native/screens/staff.screens.json` and the AI plugin's
`ai.signals`. Every line here is built, and each names the console source it
was read from. The Staff row above is ticked for Kotlin because the Android
phone and tablet walks drove the staff pages; it stays unticked for Apple
until the staff section is driven there (see "Not yet driven").

| page | what the console has that the screens lack | state |
| -- | -- | -- |
| Organization | Enterprise custom billing (`org-detail` page, `/api/admin/enterprise-billing`, needs `Idempotency-Key`) | done (action `headers`) |
| Organization | Override editor: stored plan, staff comp and caps, every quota, feature and early-access switch with what the workspace holds now, the reason code and note, saved through `/api/admin/org-override` (generated from the console's lists in `utils/org-override-fields.ts`; the route replaces the whole set, so all of it is sent). The save reports what took effect | done |
| Organization | Request or cancel erasure: the web page batches the flag and its audit row in the browser; a native client cannot build the audit row's index fields or batch atomically, so `/api/admin/org-erasure` makes both writes in one batch and tells the owner | done |
| Organization | Suspend and unsuspend sent free text where the route takes a reason code (it refused every one), and pause or resume AI (`/api/admin/lockdown` feature `ai-assist`, `ai-generate`) | done |
| Organization | How they found us (`/api/admin/acquisition`) | done |
| Organization | Subscription card with cancel, typed workspace name and reason (`/api/admin/billing/cancel-subscription`) | done |
| Organization | Rename, logo and contact, ownership transfer to a member, owner handoff (`/api/orgs/settings`, `/api/orgs/invites`) | done |
| Organization | Sign in as the owner (the console's "Impersonate owner" on the summary card): the same support session as Person, for the workspace's owner, with the same reason | done |
| Organization | Media library card (`/api/admin/media-library`, `/asset`), the activity card and the effective entitlements table (every limit as it resolves beside the plan default, the override and add-on flags and what the workspace holds; a staff route, `/api/admin/org-entitlements`, works it out as the page does in the browser) | done |
| Organization usage table | The list read `storageBytes` (the route sends `storageGb`) and showed only views, with no cost, no metered bands, no change from the older month and none of the recorded-not-priced lines. Now `/api/admin/org-usage?view=prepared` sends each rollup as the table prints it (`staff-org-usage-view.ts`, which the table imports): page views and cost with their signed change, storage, each metered band, and a month's own page with the recorded meters, money, release-gated overages and site size, or the sentence that nothing more was recorded. The AI plugin's three columns (Assist spend, AI credits used, AI overage billed) and its pool line are on the AI card, as "AI by month" | done |
| Site | Suspend and unsuspend had the same reason-code bug (fixed). Rebuilt on the console's cards: the site with its live address (one `liveDomain` on `/api/admin/sites`), status, leaving notice and the subdomain change; the custom domain with the platform's verdict, the record to add and the conflicting records (`/api/domains/status`, texts generated from `domain-status.ts`) and re-attach; ownership with the four workspace actions and the plan proposal; the move on a page of its own (`core.staff.siteMove`): search the destination by name through the workspace list, or give a workspace ID, review the plan (`/api/admin/site-transfer` GET, holds and warnings) and move; usage (counts from the server through a query load's `aggregate: { count }`, the workspace's media after the site is known through `late`); pages, email designs, layouts, components, templates and forms with their draft previews; settings snapshot; activity. Pages, email designs, layouts, components, templates and forms show the first 200 in the order the site stores them, and a full read offers Load more (load `more`), which reads the collection again 200 rows further until a read comes back short. | done |
| Person | Rebuilt: the Workspaces and Devices lists read `user.memberships` and `user.devices`, where the route answers `memberships` and `devices.rows`, so both were empty. Now the identity card (status, email verified, role, name source, last activity, phone and the do-not-contact answer), sign-in methods, the product-email answer with the console's disagreement warnings, how they found us, organizations with the seat each uses (team manager or site collaborator), the role and the sites reached, the password actions (reset email, and set directly with the console's generator; super), sign-in history with sign-out of one device (super), the addresses the account holds and the delivery records erased, email delivery, legal acceptances with the arbitration window and the pinned documents, activity, the audit trail and staff reads, system email (any staff, the route has no role gate), and the super actions. Erase asks for `DELETE` and a reason, and a refusal lists the workspaces that still need an owner and the shared addresses. **Sign in as this customer** (any staff, as the route has no role gate; not for another staff account): asks the reason the route insists on (its minimum is generated from the route's own constant) and signs the app in as the customer with the custom token the route mints, in the identity pool the token names (a support session, below). A banner on every screen names who is impersonated and who opened the session, and **Exit impersonation** returns to the staff member's own session, which was never signed out | done |
| Overview | The anomalies list read fields the route never sends (fixed), people total, top usage (the metered plugin counts stay on each workspace's usage by month), marketplace purchases and refund reversals (`/api/marketplace/admin/overview`) | done |
| Health | The nine probes (the old list read a shape the route never answers), CSP and server config (also read the wrong fields), scope drift (`/api/admin/backfill-scope`), pending erasures (`/api/admin/run-erasures`), idempotency claims | done (paged jobs: action `loop`) |
| Maintenance | `/admin/maintenance`: schedule readings and the three guarded jobs (audit archive, plugin artifact reaper, plugin verdict re-verification), generated from `maintenance-jobs.ts`; the real run stays locked until a preview has been read in this session, exactly as the console's card: the preview arms it (a preview that failed disarms it), running spends it so a second run needs a second look, and the screen says why it is locked (action `arm` and `disarm`, `session.armed`) | done |
| System emails | The page listed only templates that already had a stored document, so an email never designed was missing; now the whole catalog (generated from `system-email-catalog.ts`) with design, edit in the Besigner, send a test with the sample values, back to default; platform suppressions with filters, search and release (`/api/admin/emails/suppressions`); delivery history import; the message viewer from every delivery row (the HTML drawn natively, not in a web view: scripts, styles, frames, forms and images are taken out first, and a link opens in the system handler; plus the plain text); the delivery rows read fields the route does not send (fixed). Designing an email the first time needed the browser to encode its nodes, so a staff route does it (`/api/admin/emails/open-version`). The test asks for each variable the template takes, filled with its sample (the prompt field `each`); the drawer's populate-from picker is carried as a `lookup` field: search workspaces, sites and people by name or email through the staff list routes, and picking one fills the merge tokens the template takes (the token table is the console's own, `system-email-sample-sources.ts`, which the drawer reads too) and sets the recipient for a person with an address | done |
| Abuse reports | Queue with status and category filters, counts and the put-back deadline warning; one report with its DMCA notice, risk notice, held send, held page, payment signal, seller pattern and owner asks, and the status decision with the repeat-infringer note; the counter-notice queue and one counter-notice with the sworn statements, the clock and each step (forward, restore, suit filed, withdrawn, rejected). The risk notice's links to console pages are listed as text. "Changes made in this session" is kept on the report and the counter-notice, in the console's words: the reference and the status, with what happened to the site's clock for a counter-notice step, each verified or NOT CONFIRMED, newest first | done |
| Lockdown | Rebuilt: every native lock was refused for sending free text where the route takes a reason code. Now platform lock with the typed phrase, each lever (the core ones and the AI plugin's), workspace, site, account and domain locks with mode, takedown enforcement, self-lifting hours, billing cancel, owned workspaces, site money and owner email, unlock, check state, "what would this caller be told", resend with send-again, active locks. "Actions taken in this session" is kept: every lock, lift and resend that reaches the server leaves its lines (the act, then the billing, renewals, payouts, plugin and owner-email steps it reported), newest first, each verified or NOT CONFIRMED, at most 25 (`session.log`; the route sends the lines as `logLines`, built by the same `lockdown-log-lines.ts` the page uses) | done |
| Plugin reviews | `/admin/plugin-reviews` queue with search and status, and a submission: status, overview, capabilities, declared elements, verifier checks and findings, publisher attestation, the review checklist (toggles), versions with realm trust grant and revoke (super), stop and allow bytes, approve or reject a version, list, start review, verify, decline verification, delist, unverify, reject, take down and restore. Core staff specs, because the marketplace has no Apple package yet; the checklist, rejection reasons and status texts are generated from the plugin's model files | done |
| Marketplace reports | `/admin/marketplace-reports` (`/api/marketplace/admin/reports`): state filter, mark reviewing, resolve with a note | done |
| Revenue | Read fields its route never sends (`mrrUsd`, `byPlan`, `subscriptions`), so it was empty. Rebuilt on `/api/admin/revenue`: period, the lower-bound and coverage warnings, the two bases, how each org is treated, the gap and its causes, where the money came from, gross versus net, the orgs attribution and the plugin attribution tables (generated texts from `revenue-view.ts`). The bars of the console's charts are lists | done |
| Margin | Rows read the right bands but showed neither cost nor margin; now MRR, net, cost, margin and rating, the utilization of each band, a plan filter, worst margin first over the rows loaded. **Measure the fleet** folds up to a thousand organizations into the median and spread of every band and the fleet margin (`/api/admin/margin-utilization?view=fleet`, the page's own `fleetUtilization`), says how many it covered and whether it reached the end | done |
| Feature flags | Edit sent PATCH to a route that takes PUT, and read `enabled` and `note` where the route nests them under `value`; now label, description, on or staged rollout, plan targeting, note, with the publish confirmation | done |
| Support | The queue read the newest hundred instead of `view=queue`: now open, closed or all, the open count, tier, plan, who is owed a first reply; the thread shows who is staff | done |
| Coupons | Promotion codes live inside each coupon, so Activate and Deactivate never showed; codes are their own list now (flatten), the create form gains the expiry, and the result reports the full-use check | done |
| Alerts | Per-type switches and delivery, the digest hour (it POSTed to a route that takes PUT), the test per type (it sent none), recipients, webhook and health checks | done |
| Platform settings | Mail sent this hour beside the send-rate form. The Sales tax filing card was missing: where the platform files, the registration and filing numbers (masked, never shown back, kept or removed), the earliest filable period, where each value is set, the environment values that are not in force, save and clear with the audited reason (`/api/admin/tax-filing`; super). The country is picked from the platform's own region list in the person's language (a `country` field: `Locale.Region` on Apple, `Locale.getISOCountries` on Android and desktop), the code it stores is the two letters Stripe Tax expects | done |
| Audit log | The log was a Firestore read of the latest 100 with two equality filters. Now `/api/admin/audit-log` plans the page's own filters (action, action group, who, target type, site, scope, a date range) and search onto the query, pages it, words each row as the page does (the reason, a tenant pool, an override recorded before reasons were required), and builds the compliance export (the newest 5,000 the filters reach, before and after as JSON) that is saved or shared through the action `file`. An entry opens with its before and after, then the archive | done |
| Workspaces, Sites and People lists | Filters (plan, billing status, suspended; suspended, own domain, workspace; disabled, staff, role) with the console's newest-first order; the Workspaces list shows last activity, erasure requested, the plan each row reads as with the stored plan and the comp beside it (the route works it out as the page's Plan column does: a lapsed payer reads as free, a comp lifts it), and the Sites list opens each site on its own page. The console's column picker and header sorts are carried on all three (list `columns`): a Columns menu picks which facts each row shows (Workspaces: Plan, Subscription, Site limit with its overrides, Created, Last activity, Owner UID; Sites: Organization, Owner, Custom domain, Published pages, Created, Last updated; People: Staff role, Created, Last sign-in, Last activity), and a Sort menu sorts by every column, on the route over every row where the console's query does (Workspaces: name, Created, Last activity; Sites: name, Created, Last updated; People: user, role, Created, Last sign-in, Last activity) and on the loaded rows where it sorts the page (Plan, Subscription, Site limit, organization, owner, domain, pages), the first tap, the second and a third back to the default, as a header click cycles. The AI plugin's "AI spend (month)" column draws on the Workspaces list through a column zone any plugin can fill (`staffOrgsListColumn`), read once for the rows on the screen and sorted dearest first, the unmeasured last | done |
| Assist signal (AI plugin) | The screen read `spend.totalUsd`, `freeSpend.totalUsd` and a per-workspace `requests` the route never sends, so it showed nothing real. Rebuilt on `/api/ai/admin/signals?view=prepared` (the page's own tables as the lines it prints, money to four places under a dollar): the fleet figures, the free tier's day and whether it is paused, AI spend this month by workspace with the add-on, credits and the refusals broken down, where the money goes by tier and by model, tokens by kind, docs gaps, the questions the docs could not answer, what people actually asked (180-day retention noted) and what Assist costs by workspace | done |
| AI cards on the Organization and Person pages (AI plugin) | `ai.staffOrg` read `addon.active`, `overage.credits`, `refusals.count` and a user shape the route never sends, and its give-back sent no `idempotencyKey` (the route refuses that with a 400); `ai.staffUser` read `usedCredits` and `orgs` where the route answers `rows` and `allowance`. Both rebuilt on `/api/ai/admin/org?view=prepared` and `/api/ai/admin/user?view=prepared`, which send the sentences the cards print (`staff-org-ai-view.ts`, which the cards import): the add-on and what it costs, the pool as its named parts, used and remaining, credits given back, the owner's Free allowance, the month-end projection, the overage and its state, the refusals by reason, the generation jobs by status with the ten newest (each can be given back), tokens by kind, the top users, the usage table's AI columns by month, the margin in its tone, and the links to the override editor and Lockdown; the person's AI use in every workspace with their allowance. Give credits back and Reset this month (super or billing; meter, amount, reason, optional job id) send the `{attempt}` key in the body (action `headers` also takes it there) and report what moved. New: the AI requests card, `ai.staffRequests`, `ai.requests` and `ai.request` on `/api/ai/admin/conversations` (`?view=prepared` for who asked and the lines under each row, `?id=` for the one exchange or job a row opens): what people typed to Aglyn AI and what it answered, Assist chat and AI jobs, newest first, paged, with the brief, the fields filled in, the result and what a job made. Nothing is read until a list is opened, and each page is audited as on the web | done |
| Sales tax | The old screen read a `periods` list the route never sends. Rebuilt on `/api/admin/tax-return?view=prepared`, which runs the page's own derivations (`tx-return-webfile.ts`) over the same payload and sends what the page prints, so the verdict, the registration, the filing lines, the jurisdiction table and the sources' tables are decided in one place (the page now imports its sentences from `tax-return-view.ts`): the period menu, the verdict above the figures (do not file, review, or clean, with what was excluded), the findings with the invoices behind each (paged, searchable, one finding at a time, each invoice opening in Stripe), the return figures with Item 3 entered or not computed (record and clear, super), refunds, bounds, the facilitated sales of each source, and Aglyn's own sales by jurisdiction. The working papers CSV is saved or shared through the new action `file` | done |
| Churn | The card ranked nothing and showed no share: now each reason, flow and plan highest first with its share of the answers (new list `sort` and format `shareOf`), the departures and win-backs line, the empty-state sentences, the retention-records cap and the free-text answers with the verbatim-text warning | done |
| Do not contact | The list read `createdAt` (the rows carry `updatedAt`) and the record form lacked how it arrived, the channels, the erase-the-number switch and the account uid; the count of active numbers is back. Now the console's form (calls and texts, calls, or texts, where the console toggles two chips and refuses none) and "Opted back in" | done |
| Disabled files | The screen sent a quarantine the route refused (no workspace or site, no `by: media`) and read a `records` list. Rebuilt: look a file up by workspace or site and media id, what is set right now (each key, what it reaches, the digest warnings, the trash note, what disabling will and will not do from `media-takedown-reach.ts`), disable (reason, auto-lift hours, customer message, internal note, only this copy, kill the raw link) and release, the whole deny list with its filters and search and a per-key release, the used and clearable counts. "Actions taken in this session" is kept as on Lockdown (`quarantine-log-lines.ts`), and the full-list banners are carried: the lookup and the deny list say the list is FULL (the route sends `full`), and a file not already on a full list cannot be disabled (`takedownBlocked`), as the console's button is disabled | done |

POS register, readers, kiosk: ticked on both platforms, driven in Aglyn POS on
all five against the seeded stack and a Stripe test-mode connected account.
Everything the console register does is native: the register, returns, the
customer lookup, the last receipt and printing (cloud printer, then the
device's print sheet, as the console prints), offline cash sales, the customer
display, the self-service kiosk and its queue, every tender (cash, card readers
and Tap to Pay, the typed card, gift cards, store credit, a room charge, the QR
payment page), the delivery-app queue in the register's `posOrders` zone (the
delivery-apps plugin's own native package), and the shift, cashier PIN and
drawer operations. The typed card goes through Aglyn POS's own native card
fields on iPhone, iPad and Mac (tokenized with the site's publishable key) and
through Stripe's own form on Android phone and tablet (#1664).

What was driven (#1664, #1718, #1719, #1737, #1745, #1748, #1750): the typed
card with 4242 (paid, sale recorded, receipt), a declined card (no sale, cart
kept, every tender still offered) and a 3-D Secure card (refused or canceled,
no sale) on all five; cash with change on all five; a test-mode smart reader
paired and collecting on iPhone, Mac and Android phone and tablet; a simulated
Bluetooth reader on iPhone, iPad and Android phone and tablet (between them:
find, connect, update, collect, disconnect and forget); the readers screen on
all five; a refund and its receipt on iPhone and the return dialog on Android;
product photos on the register tiles on all five; receipt printers added, test
printed and removed on iPad and Mac, and on Android phone and tablet also the
open drawer, settings and Regenerate URL actions; kiosk pairing and its tiles
on iPhone, Mac and Android phone and tablet; shift X and Z reports on the
Android phone.

Orders, products, stock, sales: ticked on both platforms (AGL-3841), driven in
the running apps on iPhone, iPad and Android phone and tablet against the seeded
emulator stack, and on the Mac by the smoke test (orders list and detail,
product create, edit, duplicate and delete). Everything the console's Orders
and Products pages do is native: the list filters (any clause the grid takes,
through the shared filter bar) and every header sort; Fulfill items with carrier, tracking and shipping
cost, each shipment's Edit tracking, Cancel shipment and Print label; Refund
and Refund line; the dispute and payment-risk notices; Draft order, Export for
shipping and Import tracking; View customer in CRM (the CRM's Contacts list
opens the one person with that address); the packing slip, invoice and product
labels on the device's print sheet (barcodes drawn natively, ZPL for a Zebra);
Duplicate, Archive or Activate, Delete and license keys on a product; Import
(the data hub's import for `commerce.products`); and the Products page's
`productsCreate` and `productsHub` zones.

Open in the AGL-3668 rows, 2026-10-14 (found by re-checking the ticked rows
against the console; each is a console action with no native screen on main
yet, and a row is ticked again when its last one lands). Components,
Site setup and Media were ticked again with the pull requests that carry the
rest of what this list named: start from and save as a template, email block
starters, a component's icon and a theme's "What you have changed" (#1559); the
AI plugin's SEO fixes, the cover-video poster frame, the image editor and
Setup's Integrations section (the cards of the plugins running on the site)
(#1586); and the Disabled notice on a file staff took down. What is left:

- Components, layouts, templates: complete. The lists sort by every column the
  console's tables sort by (a menu of the declaration's orders, with the
  console's notice when a search or filter changes the order) and print the
  per-plan count beside Create (`3/10 layouts on your plan`, the entitlements
  quota against the server's count). Publish to marketplace on a component or
  layout is native: the detail menu offers it wherever the marketplace fills
  the `hostArtifactPublish` slot, as the console's does.
- Site setup, deliberately not built: the theme's Advanced overrides, a raw
  JSON editor. Everything else in the row is native, including the AI plugin's
  widgets in the Business profile and SEO areas.
- Plugin marketplace: built (AGL-3668), unticked until a listing is driven
  (see "Not yet driven"). Publishing a plugin (its
  bundle and manifest, the listing and every publisher statement), a
  component, layout, site template, site starter, theme, dataset schema, email
  template or email starter; choosing a marketplace starter in Create site
  (a paid or AI pick goes on to the console's Create site); the publisher
  agreement asked for and resumed by every
  publish; the publish hub's take-rate notice for the workspace's plan; the
  seller panel (profile, listings with their preview image, screenshots and
  logo from the media library, payouts, sales); a listing's owner actions; and
  both Licenses tables are native. Reporting a listing was already native.
- Datasets: Import is on the dataset's page and on its records list (an owner
  or an admin, the transfer routes' own rule), and opens the Imports and
  exports hub's import wizard on `data.dataset:<id>`, as the console's
  `openImport` does; export of a dataset is native too.

Create with AI (AGL-3854): beside Create on Pages, Templates, Layouts, Forms and
Components, in each list's create zone (`hostScreens`, `hostTemplates`, `hostLayouts`,
`hostForms`, `hostComponents`, drawn natively through `SlotWidgets`), and in the list's empty
state. The AI plugin's `ai.create` screen reads `/api/ai/create` (whether the entry is drawn and
as what, the brief's words and choices, a template's collections, the month's credits) and
follows the job through `/api/ai/create/:jobId` (plan, estimated cost, Confirm, Cancel, the draft
opened natively or in the Besigner); it starts, confirms and cancels through the console's own
jobs routes. Driven on the Android phone and tablet against the local stack. No drive record
shows it on iPhone, iPad or Mac yet (see "Not yet driven"); the AI job screen and AI job links
were driven on iPhone and Mac (#1744).

The media library's "Default sharing for new media" card is in Workspace
settings, where the apps keep the workspace's defaults.

Texts (`sms`): the plugin is infrastructure with no console page of its own.
The console's texts surfaces are the Commerce settings card's "Also send as
texts" switch (native: `sms.texts`, Customer texts) and the order dialog's
"Resend receipt" Text channel. Both platforms' orders have it now: the
Apple order detail sends a receipt by email or, where the store has texts on,
by text (AGL-3652), which was the one thing keeping the Apple box above
open. The card's per-moment email
switches belong to the Commerce settings and are not part of this row. A
funnel has no page design of its own, so it has no Besigner entry.

Workspace settings (AGL-3671): all twelve sections of `[orgSlug]/settings` and the Plugins pages are native, in the
console's words (`native-workspace-settings-match-the-console.spec.ts` holds them to its source). The logo and favicon
are picked from the workspace's media library with the Setup pickers' field, the time zone from the console's list, a
hold's `?notice=` link opens its review request, and a marketplace plugin's page installs, updates, splits and removes
it (the uninstall impact check included) and draws its settings from its manifest. The console's `PluginSiteSet`
hands the uninstall dialog no plugin id, so its impact check never runs from the plugin page and always asks for the
typed word; the apps pass the listing's, so the check runs. The Integrations page is a slot (`orgSettings`) no plugin
fills today; the native screen has the same slot and the console's empty line.

Not screens: `signin`, `signup`, `signout`, `sso`, `reset-password`,
`verify-email`, `account-recovery`, `auth/handoff/*` and `edit-access` are the
sign-in flows the shell already owns.
