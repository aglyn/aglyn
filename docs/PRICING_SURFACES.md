# Changing a price

Every place a charged price has to reach, and the order to reach them in.

A price lives in nine places. Six are in this repo, one is at Stripe, and one
is a page somebody edits by hand — and the last of those is the one that has
been missed, twice. This file exists because the failure is not forgetting to
change a price; it is changing it in five places and believing that was all of
them.

## Why the order matters

Two of these surfaces face customers and they fail in opposite directions:

- **Stripe ahead of the page** — checkout takes more than `/pricing` quotes.
  This is the urgent one. A page quoting less than checkout is a price a
  customer can point at, and it is a refund conversation at best.
- **The page ahead of Stripe** — the page promises a price checkout does not
  honor. Less dangerous, still wrong.

So the page and Stripe move as close together as a human can manage, and
everything else can follow.

## The surfaces

| #   | Surface                                                              | What it is                                        | How it changes                                                                |
| --- | -------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | `libs/aglyn/src/lib/app-utils/plan-entitlements.ts` → `PLAN_PRICING` | The number the product computes from              | edit                                                                          |
| 2   | Stripe price objects                                                 | What a card is actually charged                   | **new objects** — a Stripe price is immutable; create and archive, never edit |
| 3   | `STRIPE_PRICE_*` env vars                                            | Which price id checkout uses                      | Vercel env, console project, then **redeploy** — env is injected at build     |
| 4   | `tools/scripts/check-pricing-drift.mjs` → `LOCKED`                   | The independent pin the lock is enforced against  | edit, **only with #5**                                                        |
| 5   | `docs/DECISION_LOG.md`                                               | The record of who decided and on what evidence    | append an entry, newest first                                                 |
| 6   | `tools/marketing/pricing-copy/tables.json`                           | The generated source the site is transcribed from | regenerate, do not hand-edit                                                  |
| 7   | **`/pricing` on the marketing site**                                 | What a visitor reads                              | **by hand in the besigner** — see below                                       |
| 8   | Figma pricing frames                                                 | The design of record                              | by hand; the reconciler reports the gap but cannot close it                   |
| 9   | **`/pricing`'s SEO description**                                     | The price quoted in search results and link cards | **by hand in the besigner**, a separate field from the body — see below       |

Plus the Drive source-of-truth doc (Pricing & Packaging → 00-Pricing-Source-of-Truth),
which is the non-engineering record and is not checked by anything here.

## The two that get missed

**#7 is not generated.** `tables.json` holding the new figure is not the page
holding it. The marketing site is built by clicking in the besigner, so
regenerating #6 changes a file the page was transcribed from and nothing that
a visitor sees. Nothing in CI can tell you the page is stale, because the page
is not in this repo.

`apps/console/specs/published-pricing-table-parity.spec.ts` carries the
`PUBLISHED` rows as literals for exactly this reason: they are what the page
says, maintained by hand, so a difference between them and `PLAN_PRICING` is
the gap made visible. **When you republish the page, update those literals in
the same commit** — otherwise the spec goes on describing a gap that no longer
exists, and the next reader believes it.

The page was republished on 2026-09-07 — first to version `zj-21jtrPG` of
screen `v0clP6xQl-`, which brought every row but one onto the code, then
again to close that row: the extra-site add-on, $5 · $4 · $3 → $8 · $8 · $8
on Scale, Advanced and Agency, the rate AGL-2652 ratified (with the $0.36
dataset-storage and $0.40 CRM-records rates, which the page already carried).
The parity spec's literals were updated the same day, and the 2026-09-07
entries in `docs/DECISION_LOG.md` record the was → now of every row that
moved.

It was republished again on 2026-09-20 to version `pHMLIs5UF5`, "Business
extra site $8 (AGL-3195)": the Business extra-site cell $5 → $8, on the
desktop add-on table and in the Business mobile panel, the two stored text
nodes that carry it. The version was a copy of the live one with only those
two nodes changed, published the way the console publishes (the screen's
`versionId` pointer), and the tenant cache dropped through the revalidate
route. The parity spec's literal and the Figma extraction under
`tools/marketing/pricing-copy/` moved in the same commit; the Figma frame
itself still read $5 until 2026-09-21, when it was brought to $20 with the
rest of the AI pass below.

Later the same day it was republished to version `Te6EHU387Y`, "Extra site $20 on
every tier (AGL-3198)", a copy of `pHMLIs5UF5` with the twelve extra-site cells
moved to $20: the six in the desktop table and the one in each of the six plan
panels. The same pass republished `/duda` to version `MNljGe3zbX`, whose one
sentence quoting the add-on now reads $20/mo, and it is the reason the
comparison pages count as a pricing surface: a rate quoted in prose there is
as live as a cell here. The per-site cost calculator on
`/resources/multi-site-cost-sheet` (AGL-2968) carries Aglyn's plan prices and
the extra-site rate as constants inside a sandboxed embed, which no parity
spec reads, so a rate change owes it an edit too.

### 2026-09-21 — the Figma frames caught up, and the declarations are gone

Surface #8 had drifted further than "a stale cell". Read by `characters`
rather than by layer name, the four Pricing frames were missing **five** pieces
of AI content outright: the `Aglyn AI: generate…` row, the `AI credits / mo`
row, the `AI credits, per 1,000 over the included band` row, the **Aglyn AI
add-on card**, and the **"What does Aglyn AI cost?"** FAQ entry. The
plan-limit FAQ answer was also the pre-AI wording, and the extra-site row still
read $10/$8/$5.

All of it was added or corrected across `Pricing`, `Pricing — Widescreen`,
`Pricing — Tablet` and `Pricing — Mobile`. Every table is a VERTICAL
auto-layout, so a row is `insertChild` and the frame reflows itself — the
earlier belief that these tables were absolutely positioned was wrong, read off
computed x/y in a metadata dump.

`copy-*.json` was then **re-extracted** from fresh dumps, and
`FRAME_STALE_CELLS` and `USAGE_STALE` are now both `{}` — the honest steady
state their own comments describe. `check:pricing-tables` reconciles 432
compare cells, 179 add-on capacity cells and 48 add-on card cells with **zero**
declared divergences.

⛔ **Re-extraction is destructive when the frames are behind.** `copy-*.json`
had been maintained ahead of Figma, so extracting before the frames were fixed
would have deleted the add-on card and the AI FAQ entry from the artifact the
reconciler reads. Diff a candidate extraction against the committed files and
look at what goes MISSING before adopting one.

⚠️ **A metadata dump carries a layer's `name`, not its text**, and a cloned or
duplicated node keeps the name it was cloned from. Verify frame copy with
`node.characters`; set `autoRename = true` and the name after editing, or the
next extraction reads the old value.

On **2026-09-21** it was republished to version `ZZkN4U426l`, "Starter AI
credits 750 / mo and $3 per 1k (AGL-3203)": four stored text nodes, because a
row lives in four places and a republish that edits two of them is a page that
contradicts itself on a phone. The band cell in the desktop compare table and
in the Starter plan panel, and the rate cell in the desktop usage table and in
the Starter panel of the mobile rates accordion. `8ac82d78a` had already moved
`PLAN_ENTITLEMENTS.starter.assistCreditsPerMonth` to 750 and
`PLAN_PRICING.starter.extraAssistCreditsUsdPer1k` to $3.00, so the page was
quoting no rate for usage the product was billing — the dangerous direction.
The parity spec's two rows were un-pinned in the same commit.

⚠️ The version was cut from whatever was LIVE at the moment of the cut, not
from the version the work started on. A first draft (`hnvbBlI1qZ`) had branched
from `Te6EHU387Y` hours earlier; by publish time a peer had shipped
`q7m6kY1j9A`, the AGL-2968 calculator band, and publishing that draft would
have silently deleted nine nodes nobody would have thought to look for. The
draft is retained, renamed to say what superseded it. **Re-read the screen's
`versionId` immediately before you branch, and diff your new version against
the live one — not against the one you started from.**

**#9 quotes the price in prose and nothing reads it.** `/pricing`'s
description is a plain-text field on the screen's detail page, separate from
the body, and it propagates into `<meta name="description">`,
`og:description` and `twitter:description`. It is not generated and no guard
can see it, so the body of the page can be entirely correct while search
results and every shared link still advertise the old price. Fix it in the
same pass as the body; it is a different field and it will not follow.

### 2026-12-07 — storage is stated as the workspace total

The compare table's "Storage per site" row printed the per-site figure a plan's
storage is sized from (250 MB · 2 GB · 5 GB). Storage is one allowance for the
workspace, that figure times the sites the plan includes, so Pro holds 15 GB
and the row said 5. No allowance moved; the row is now generated as "Storage,
shared across your sites" with the totals (`pooledStorageMb`).

Surface #7 was republished on 2026-12-08 to version `oG28Eryd81` (was
`Ti2VipenSW`) with `tools/scripts/publish-pricing-pooled-storage-row.mjs`:
seven stored text nodes, the grid's label and Pro cell, the label in each of
the four plan tabs, and the Pro tab's value. The parity spec's literal moved in
the same pass.

Surface #8 caught up on 2026-12-08: in the four Pricing frames (`77:38`,
`572:1218`, `572:2890`, `247:3566`) the row's label and Pro cell were edited in
place (text nodes `87:119`/`87:125`, `572:1510`/`572:1516`,
`572:3182`/`572:3188`, `268:2022`/`268:2023`). The frames as they stood before
were kept beside them as `history · Pricing … · storage per site (before
2026-12-08)`. The frames were otherwise current, so `copy-*.json` was patched
on that one row rather than re-extracted, and the `FRAME_STALE_CELLS` entry and
the row's `frameLabel` are gone.

### 2026-12-15 — the yearly plan paid monthly is named on the page

AGL-4286 added a third way to pay for Starter and Pro: the yearly price,
charged month by month on a 12-month commitment. No price moved, so surfaces
1 to 6 are untouched; the page, the calculator and the frames gained wording.

Surface #7 was republished on 2026-12-15 to version `vottbzLrnF` (was
`oG28Eryd81`): four stored text nodes. The Annual tab's sub-line on the Starter
and Pro cards now reads "$192 billed yearly, or $16 a month for 12 months" and
"$588 billed yearly, or $49 a month for 12 months"; the FAQ answers under
"Monthly or annual billing?" and "Can I change or cancel anytime?" say what the
commitment is and that canceling stops the renewal while the plan bills to the
end of the term. The calculator page (`DLvsEL-aO-`) went to version
`WOaK1E0cGt` (was `4_4TGvoHVm`): its Billing help line names both ways to pay
the yearly price. Its figures did not change, because the option costs each
month what the yearly plan already showed.

The page went out together with the `release_yearly_paid_monthly` flag being
turned on for every workspace, so it never offered a way to pay that Billing
did not. A workspace that had already paid for its year up front was given a
per-workspace override keeping the option off for it.

Surface #8 was edited the same day: the same four strings in the Pricing
frames, with the frames as they stood kept beside them as history. The frames
were otherwise current, so `copy-*.json` was patched on those four strings
rather than re-extracted.

### 2026-10-01 — republished AHEAD of billing, and the rule that makes that safe

When a price rises — or a band shrinks, which is the same thing — the page goes
first, so that from the republish until the deploy it quotes more than
production bills (or promises less than production includes), never the
reverse. A page quoting less than checkout is the urgent direction above; a
page quoting more for a day is not.

On 2026-10-01 `/pricing` (screen `v0clP6xQl-`) was republished to version
`ZqxHI66ATZ`, "Page views $0.36 and bandwidth bands (AGL-1879, AGL-3444)": the
page-view cell `aQCceq6U4W` to "$0.36 / 1,000"; the bandwidth row to 35 · 60 ·
90 · 145 · 175 · 790 GB in BOTH the desktop compare table (`C3oFLVp_Ct`,
`xyyWBGRcwZ`, `57wlzIAcAq`, `P9rbaJ3Wmd`, `11Bq-jNDQh`, `IjzIRIwOGn`) and the
six mobile plan panels (`4pyJAdNqX5`, `eBq4LpeK4g`, `nGHS0TH9oX`,
`XXmf0O3gfa`, `1wzSCLDebB`, `Q5xiBvBks3`); and the Scale room-to-grow strip
to "145 GB bandwidth" in `1vMwEC7XXV` and `_99Id5AtWv`. `/alternatives/webflow`
(screen `gQUbX_KOk7`) went to version `zTbkt6ySIS`, quoting $0.36 per 1,000,
and the calculator's site variables followed.

⚠️ The mobile panels are not in the served payload a `curl` reads, so a
transcription taken off the HTML finds the desktop cells only. Edit by node in
the besigner, and count the nodes a row lives in before calling it done.

Later the same day it was republished again, ahead of billing, to version
`4goVJMQCh9`: page views $0.70 and form submissions $0.07 per 1,000, the
bandwidth row 20 · 35 · 55 · 90 · 105 · 485 GB in the desktop cells and the six
mobile panels, and the Scale strip's "90 GB bandwidth"; `/alternatives/webflow`
went to version `-jEj6Vk0Eq` and the calculator's variables followed.

### 2026-10-02 — Vercel's decimal GB, nam5, and the API as a function

On 2026-10-01 the cost model took three facts on board (AGL-3444): Vercel
bills transfer by the decimal GB, production's Firestore is `nam5`, and a page
view's analytics beacon and every `/v1` request are functions. Page views
$0.70 → $0.80 and form submissions $0.07 → $0.08 per 1,000; the bandwidth
bands 20 · 35 · 55 · 90 · 105 · 485 → 20 · 30 · 45 · 70 · 80 · 395 GB; the API
bands 100k · 300k · 1M · 5M → 1.5k · 5k · 17k · 85k a month; and the API
overage on Advanced and Agency $0.20 and $0.15 → $0.25 per 1,000. Per the rule
above they were republished on 2026-10-02, BEFORE the promotion that bills
them:

- `/pricing` went to version `-jejSg7GLa`: the page-view cell (`aQCceq6U4W`)
  and the form-submission cell (`_4aeO1e1lf`); the bandwidth row in the
  desktop cells and the six mobile panels; the "API access" row in the four
  desktop cells (`LO-C0ctVsX`, `1Ch9wpFueA`, `ZzoEjN9-fJ`, `0tmOwxBwQI`) and
  the four mobile panels (`OKAvIuz-_u`, `O_JkndyspV`, `78l74v-ICr`,
  `rCJmfDzHG_`); the Advanced and Agency cells of "API requests, per 1,000
  over limit" (desktop `qjVxdVCQdN`, `A9RzUA2JGM`, mobile `HC8_EHkl6l`,
  `Ld97lqZz0Z`); the Business plan card's feature line "API access · 1.5k
  req/mo" (`7HnQ3s4-jo`, `aHQGeLTPgE`); and the room-to-grow strips, each in
  two nodes: Scale's "5k API requests/mo" and "70 GB bandwidth" (`1vMwEC7XXV`,
  `_99Id5AtWv`), Advanced's "17k" (`lf2hQCN09V`, `WHZY4HVAaB`) and Agency's
  "85k" (`a2mSWiFsmr`, `_LxrAWxlN3`).
- `/alternatives/webflow` went to version `MmyN28bYIs`: the sentence quoting
  the metered rates.
- `/use-cases/saas-websites` (screen `RW-hQ3pFrd`) went to version
  `x5iCQ0J0dn`. Its API card had quoted the request bands ("100k requests/mo
  on Business, 1M on Advanced"); it now names none ("REST API with scoped keys,
  on Business and above"), so a band change no longer reaches it. A product
  page that quotes a band is a pricing surface; prefer not to quote one.
- The pricing calculator (`/resources/pricing-calculator`) and the simple cost
  sheet (`/resources/multi-site-cost-sheet`) read Aglyn's figures from SITE
  VARIABLES rather than from the page body: `plan_rates.page_views_per_1k`
  and `.forms_per_1k`, and, per paid plan, `plan_<id>.bandwidth_gb`, `.views`
  (the band × 1,048,576 ÷ 1,012.8 KB a view), `.views_ceiling` (the larger of
  100,000 and three times `.views`), `.api` and `.api_rate`. No parity spec
  reads them, so a rate or band change owes them an edit too. They moved with
  this republish.

The parity spec's gaps were folded back into single rows the same day.

The four Figma frames caught up on 2026-10-02, redrawn together with the
AGL-3469 and AGL-3476 figures below and re-extracted into `copy-*.json`. Every
`FRAME_STALE_CELLS`, `TIERS_STALE`, `USAGE_STALE` and `FRAME_STALE_METERED`
entry those three issues had declared is deleted, and `check:pricing-tables` is
clean again with zero declared divergences from the frames.

### 2026-10-02, later — every plan covers its full-use cost plus 30% after card fees

AGL-3469 cut the included bands so every paid plan covers its cost at 100% of
every band plus 30%, after Stripe's fee — storage and form submissions per site
first, then dataset storage, campaign email, CRM records, one-to-one email and
Starter's and Pro's bandwidth — and cut the included collaborators, team seats
and datasets so buying more is a real choice. AGL-3476 priced the three
pass-through rates to keep 30% after the card fee: storage $0.0349 per GB-month,
page views $0.83 and form submissions $0.083 per 1,000. Both were republished
on 2026-10-02 BEFORE the promotion that bills them, and every page that quoted
a moved figure moved with them:

- `/pricing` went to version `qE5PwfZM-K` (88 edits on 86 nodes): the compare
  table's storage, bandwidth, team seats, site collaborators, datasets, form
  submissions, CRM records, one-to-one and campaign email rows, in the desktop
  cells and all seven plan panels; the Starter, Pro and Business plan cards
  ("25 pages · 2 collaborators", "3 sites · 3 collaborators" and "2,500
  campaign emails/mo", "10 sites · 5 collaborators" and "15,000 campaign
  emails/mo"); the Scale, Advanced and Agency strips ("5 collaborators", Scale
  "25,000 campaign emails/mo"); and the metered section — the paragraph now says
  "cost plus a 30% margin, after card fees", and the three rates. The SEO
  description quotes no moved figure.
- `/alternatives/webflow` → `k5VFgsxyYJ` (the metered rates and the seats
  sentence); `/alternatives/squarespace` → `uZGvM7VkC5`, `/alternatives/wix`
  → `rQPNNXkuJ3`, `/alternatives/shopify` → `cchHOzhEiC` and
  `/alternatives/duda` → `fwSdslyYNw` (the seats row, "2 · 3 · 5 · 5 · 10 ·
  10"); `/product` → `nQNoMt30-J` (plan-card collaborators);
  `/campaign-landing-pages` → `sT72n37Dkg`, `/launch-day-email` →
  `DWEf1r0vxn` and `/ai-campaign-email` → `qQVGriCbyd` (campaign and
  one-to-one email bands); `/brand-assets-and-sites` → `SAxswMrffg` (storage
  per site); `/resources/pricing-calculator` → `xE1HkWSogI` (its metered
  sentence).
- The calculator's site variables — `plan_rates` (0.83 / 0.083 / 0.0349) and
  each `plan_<id>` with every moved band and its derived `views`,
  `views_ceiling` and `forms_ceiling` — and the `estimate_plan` function's
  dataset-storage label, which now prints Starter's 0.5 GB rather than rounding
  it to 1.
- The four Figma frames were redrawn the same night (201 text nodes, AGL-3444's
  bands and rates included).

Comparison pages that quoted the seat ladder are why the seat row is a pricing
surface: a band quoted in prose is as live as a cell here. Prefer not to quote
one.

### 2026-10-02 — video, audio and file downloads count 1.6× (AGL-3474)

Origin-served media counts against bandwidth at `ORIGIN_MEDIA_BANDWIDTH_WEIGHT`
(1.6, derived), so it bills past the band at 1.6× the page-view rate. That is a
price rise for anyone serving video, so the page went first: `/pricing` states
the sentence on aglyn.com (read from the live page's text on 2026-10-04, before
the promotion that bills it), and no page in the sitemap says media is exempt.

- `/pricing`, in the metered section beside the page-view row: the sentence in
  `tables.json` → `metered.mediaNote` (`ORIGIN_MEDIA_BANDWIDTH_SENTENCE`).
  `check:pricing-tables` fails any breakpoint that states a different weight,
  and reads nothing until one states it.
- The four Figma frames state it directly under the metered paragraph (under
  the sub-line on mobile), in a clone of that text node, and `copy-*.json` is
  re-extracted. So `check:pricing-tables` now reads a stated weight on every
  breakpoint, and a frame that drifts from 1.6× fails it.
- The calculator converts a band to views and has no media input, so it moves
  only if a video line is added to it.
- The docs (`bandwidth.md`, `billing-and-plans/overview.md`,
  `media/overview.md`) already state it; `media-bandwidth-weight-copy.spec.ts`
  holds them to the code's sentence.

### 2026-10-05 — "and other media served from our servers" (AGL-3518)

Private images now count toward bandwidth like files, so the media sentence was
broadened, general on purpose, before the code that counts them landed:
"Video, audio, file downloads and other media served from our servers count
1.6× toward bandwidth, because serving them costs more than serving pages."

- `/pricing`: node `N-m49_NSMG` on screen `v0clP6xQl-`, version `1rNY19KoQ7`.
- Figma: the four frames' sentence nodes `2253:2351` (desktop), `2253:2352`
  (widescreen), `2253:2353` (tablet) and `2253:2354` (mobile), edited in place,
  and the one string patched in each `copy-*.json` (the frames were otherwise
  current, so nothing was re-extracted).
- The weight still reads as `count 1.6× toward bandwidth`, the shape
  `check:pricing-tables` parses.

### 2026-10-19 — `/managed` quotes Site Care, Managed and the project prices (AGL-3960)

`/managed` (screen `qnuMY13VsS`, version `COCDoTk7vn`) is a pricing surface.
It quotes Site Care ($49 a month, $588 a year on yearly billing), Managed
Starter ($74 a month, $65 a month billed yearly: Starter plus Site Care),
extra Site Care time ($79 per started hour) and the project starting points
(landing page from $249, redesign from $749, logo or brand kit from $349), in
the hero, the "What it costs" section, the fair-use list, the bigger-jobs row,
the FAQ and the SEO description. It was written by
`tools/scripts/publish-managed-landing-page.mjs`, whose constants restate
`SITE_CARE_ADDON_MONTHLY_USD`, `PLAN_PRICING.starter` and the 2026-10-19
Decision Log figures; a change to any of them owes this page a new version.

### 2026-10-19 — `/managed` no longer quotes a price (AGL-3998)

`/managed` (screen `qnuMY13VsS`) is no longer a pricing surface. Version
`W4VceCRSjF`, which replaced `COCDoTk7vn`, states no price, rate or starting
figure in its body, its FAQ or its SEO description, so a price change owes it
nothing; `4EvGpOyRjG`, live since, keeps that and only changes the hero's
picture and the FAQ's background. Prices are published on `/pricing`, and only there. The page says
what is true without one: one price covers the plan and Site Care, monthly or
yearly, with no build fee; a bigger job has one flat price agreed before work
starts; extra time is billed only after a yes.
`tools/scripts/republish-managed-landing-page.mjs` made the change, and
`publish-managed-landing-page.mjs` no longer carries a figure. Both refuse a
page or an SEO description that states a dollar figure, so neither can bring
one back.

### 2026-10-20 — a picture can state a price too (AGL-3998)

The text check cannot read a picture. `4EvGpOyRjG`'s hero showed Northwind's
shop grid (`DJdz0ISx5R`, `commerce-storefront.png`), which prints a price
under each of its twelve products, so `/managed` stated prices again with no
dollar figure anywhere in its text. Version `IO02sEaW0U`, live since
2026-10-20 00:22Z, changes only the hero's picture, to the Northlight studio's
site live on its own domain (`dl2ylkIvsu`, a frame of film C with no caption
and no figure). The versions so far: `COCDoTk7vn` → `W4VceCRSjF` →
`4EvGpOyRjG` → `IO02sEaW0U`. Before a picture goes on a page that states no
price, look at it: a shop, a menu, a checkout or a pricing table in a
screenshot is a price on the page.

### 2026-10-20, later — the films' players show frames with no caption (AGL-3998)

The two film players on `/managed` showed their films' library posters before
anyone pressed play, and each poster has the film's caption burned in. Version
`MuMb5a8jki`, live since 2026-10-20 00:41Z, changes only the two players'
posters, each to a frame of the same film with no caption and no figure in it:
film A's to `xF-YhRAiu2` (Marlow Bakery live on its own domain, 28.4 s) and
film D's to `VV9BJUsgaS` (Ridgeline Outfitters in the editor, 17.767 s). The
library posters `v2sbemHaD1` and `opiiHe6jgz` stay as they are for the film
band and the other pages that play the films. The versions so far:
`COCDoTk7vn` → `W4VceCRSjF` → `4EvGpOyRjG` → `IO02sEaW0U` → `MuMb5a8jki`.

### 2026-10-29 — the pricing calculator prices Aglyn AI as tiers (AGL-3965)

The calculator (`/resources/pricing-calculator`) still priced Aglyn AI the
way it sold before AGL-3965: switching on generation forced the plan's own
add-on, each plan offered only that one, and `plan_starter` carried no
included credits, although Starter has included 750 since 2026-09-20. So it
quoted more than billing charges for any brief that used AI. Every other
figure it carries was read against `origin/production` the same day and was
current: plan prices, every band, every add-on and overage rate, the three
metered rates and every feature level.

- `estimate_plan` (`catNvLFb59`, 306 → 347 cards): for each plan, the
  cheapest of overage at the plan's rate or any one of the six tiers plus
  overage past it, the way billing charges it; generation adds nothing on its
  own, and the itemized line names the tier. Its worst case applies 715 of
  `FUNCTION_MAX_OPERATIONS`.
- `plan_starter`: `has_assist` 0 → 1 and `ai_credits` 0 → 750.
- `plan_rates` gains `ai_<tier>` and `ai_<tier>_credits` for Spark through
  Studio, read from `AI_TIERS`. A tier price or band change owes them an edit,
  and no parity spec reads them. `plan_<id>.ai_addon` and `.ai_addon_credits`
  are still there, holding the legacy tier's figures, and nothing reads them.
- The screen (`DLvsEL-aO-`) went from `967xr9GJ5O` to `LOLTIHnVcD`, "Aglyn AI
  tiers and Starter credits (AGL-3965)": the Aglyn AI help sentence (node
  `9tKawMBMRf`), which names no tier price, and Aglyn's "AI site and page
  generation" cell (`qIkq-BS74D`), now "Included on every paid plan, uses AI
  credits".

Every quote that moved went down, to what billing has charged since
2026-10-19, so it went out at once. A brief with no AI quotes exactly what it
did before.

### 2026-10-29, later — the pricing calculator quotes Site Care (AGL-3954)

The calculator now has a Site Care switch, so it is a Site Care pricing
surface: a change to `SITE_CARE_ADDON_MONTHLY_USD` owes it an edit.

- `plan_rates.site_care` is 49. `estimate_plan` (`catNvLFb59`) gains a
  `site_care` switch and a `c_site_care` line, priced once per workspace and
  the same on every plan, the way the Event Calendar is. It never changes
  which plan wins.
- The screen (`DLvsEL-aO-`) went from `LOLTIHnVcD` to `K7pXMVxoVn`, "Site
  Care switch and line (AGL-3954)". The switch, "Site Care: we make your site
  changes for you", sits after the Event Calendar's in "What you switch on".
  The itemized line, "Site Care", carries the note "Up to about an hour of
  work a month, done within 2 business days". Both take their wording from
  `/pricing`'s Site Care card.
- Like the Event Calendar, it counts in Aglyn's figure in the platform
  comparison ("the add-ons this brief needs"). It states no extra-time rate
  and no project price.

With the switch off, every figure on the page is what it was before.

### 2026-11-03 — v4: four plans, Pro at $49/$69, runs metered (AGL-4126, AGL-4143)

Pricing v4 is a price RISE on Pro ($39/$56 → $49/$69) and a band rise
everywhere else on Pro, so the page goes first (2026-10-01 above): it may
quote more than billing charges for a while, never less. The code lane
(AGL-4143) moved these surfaces:

- **#1 `plan-entitlements.ts`:** `SELF_SERVE_PLANS` is Free, Starter, Pro;
  `RETIRED_PLANS` names Business, Scale, Advanced and Agency, whose rows stay
  for reading; `PLAN_LADDER` orders every plan a workspace can be on.
  `PLAN_LABELS.enterprise` is "Custom". Pro: $69 / $49, every Business
  feature, unlimited counts and add-on ceilings, 1,500 API requests at $0.50
  per 1,000 past them, 0.5% on physical sales. `extraRunsUsdPer1k` is new —
  $0.02 per 1,000 runs (`RUN_OVERAGE_USD_PER_1K`, from `perRun` at cost + 30%
  kept after card fees) — billed by `report-usage` through
  `estimateRunOverage` and shown on Billing → Usage. The commerce plugin's
  recurring billing and gift cards, and the AI plugin's deep model picks,
  start at Pro.
- **#3 env:** checkout and the plan switch read `STRIPE_PRICE_STARTER*` and
  `STRIPE_PRICE_PRO*` only, and the per-plan add-on env is read for those two
  plans only. The retired plans' `STRIPE_PRICE_*` vars can be removed from the
  console project; `STRIPE_PRICE_PRO` and `STRIPE_PRICE_PRO_YEARLY` must point
  at the v4 prices (`price_1UXszBDYHP4psn7hHDzdaF3v` monthly,
  `price_1UXszEDYHP4psn7hbmVBNVmN` yearly) before the promotion carrying this
  ships, then redeploy.
- **#2 Stripe:** `setup-stripe.mjs` mints Starter and Pro only, Pro under
  `aglyn_pro_v4` / `aglyn_pro_v4_yearly` (both exist live); the `aglyn_pro_v2`
  pair stays as history, never re-minted. Archiving the eight retired base
  prices is a by-hand step, not done here.
- **#4 `LOCKED`:** Pro 69 / 49 and physical 0.5; the retired rows stay pinned
  at the figures they were last sold at. `lib/pricing-drift.mjs` reads Pro's
  base price under the v4 key and no longer compares the retired plans'.
- **#5 `DECISION_LOG.md`:** the 2026-11-03 entry, titled as the Drive entry.
- **#6 `tables.json`:** regenerated. The Figma frames still carry v3, so the
  generator declares each stale v4 cell (`FRAME_STALE_CELLS`,
  `COLUMNS_STALE`, `USAGE_STALE`, `FEES_STALE`), reads the frames' "Enterprise"
  as the Custom plan (`FRAME_LEGACY_PLAN_LABELS`) and declares the new runs row
  absent; each declaration reports itself for deletion the moment the
  re-extracted frames catch up. The compare columns still follow the frames'
  eight-plan shape — dropping the retired columns is the page lane's.
- `tier-margin-floor.spec.ts`: the ladder the rule is held on is Starter and
  Pro; Pro pins at "$47.55 net of Stripe, vs $28.94 cost", 38% at full use.

Owed by other lanes, in the order above:

- **#7 `/pricing`** and **#9 its SEO description** (page lane): four columns,
  the Pro figures, Custom, the runs rate, 0.5% physical; the "Need more scale?"
  strip names retired plans.
- **#8 Figma** (Figma lane): the four frames, re-extracted into
  `pricing-copy/copy-*.json`, after which the declarations in #6 are deleted.
- **The calculator** (`plan_rates`, `plan_<id>`, `estimate_plan`): Pro's
  price, bands, 0.5% and the runs rate; the retired plans out of the
  comparison.
- **Terms §4.1** (legal lane): names the seven self-serve plans; the Google
  Doc first, then the site, with a `LEGAL_DOCUMENT_VERSION` bump.
- **Native** (`SignUp.swift`, `SignUp.kt`): the sign-up plan lists, in their
  own PRs.
- **The Drive source-of-truth doc** still prints Pro at $56;
  `check:pricing-drift` reports it when Drive is mounted.
- **The AI credits block** (Lane B) replaces the six AI tiers and their
  per-plan legacy env.

### 2026-11-05 — the Site Care project price list goes on `/pricing`

The Pricing Decision Log entry of 2026-11-05 gives nineteen Site Care projects
one flat price each (landing page and logo or brand kit become flat at $249
and $349; redesign stays "from $749"). No code constant, Stripe price or
calculator variable carries a project figure, so the page is the surface, and
the Terms point at it rather than restate it.

- `/pricing` (screen `v0clP6xQl-`) went from `d4QVrkm2vn` to `TWPqpAD3gb`,
  "Site Care project prices panel (Pricing Decision Log, 2026-11-05)",
  published 2026-11-05 22:36Z and revalidated: a full-width "Site Care
  project prices" panel under the add-on cards (three columns, Pages / Store
  and content / Brand and setup, stacking below `md`), built from the
  section's own card, eyebrow, title and sentence nodes; the Site Care card's
  project sentence (`mlO4E8cgvQ`) shortened to "Bigger jobs have one flat
  price, agreed up front:" holding a text-style button, "see project prices
  ↓", whose click scrolls to the panel (an element interaction: a bare
  `#fragment` goes nowhere, AGL-2867); and the Managed sentence
  (`Ee7idKukUk`) ending "Bigger jobs are priced flat up front, from the
  project prices above." Three nodes changed, 68 added, none removed. The
  section exists once and serves every breakpoint, so there is no mobile
  copy to keep in step. The SEO description quotes no project price.
- `tools/scripts/publish-pricing-site-care-project-prices.mjs` wrote it: one
  constant per price, dry run by default, `--write` cuts the version,
  `--publish` re-checks it against live and moves the pointer. A price change
  on the list owes the page a new version through the same shape.
- `tools/marketing/pricing-copy/copy-*.json`: the card and Managed strings.
  The Figma frames still carry the old sentences and no panel; re-extracting
  before they catch up would bring the old strings back.
- Terms §4.24 (Google Doc revision 26) now prices a listed job from the
  published list; its page version publishes separately.

Revert: point `v0clP6xQl-`'s `versionId` back at `d4QVrkm2vn` and revalidate.

### 2026-11-16 — the API on Starter: code first, the page after billing (AGL-4226)

Starter gains the API (500 requests a month, $3.00 per 1,000 past them, a
20,000 monthly ceiling) and every plan a per-workspace rate limit. The API on
Starter is a NEW line (a band up), so it publishes after billing is live:

- `tables.json` is regenerated and now carries the Starter cells and two new
  compare rows, **API monthly ceiling** and **API requests per minute, whole
  workspace**. `build-pricing-tables.mts` declares the two Starter cells
  (`FRAME_STALE_CELLS['API access · Starter']`,
  `USAGE_STALE['API requests, per 1,000 over limit · Starter']`) and the two
  new rows (`EXPECTED_MISSING`) ahead of the frame. Each declaration fails the
  reconciler the day the frame catches up, and is deleted then.
- `/pricing`, the calculator variables, the comparison pages and the Figma
  frames change by hand after the release, from before→after rows the owner
  approves.
- **Starter's overage rate and its ceiling** (moved from $0.50 / 50,000 to
  $3.00 / 20,000 by the overage audit, 2026-11-16). Each is written once —
  `PLAN_PRICING.starter.extraApiRequestsUsdPer1k` and
  `PLAN_ENTITLEMENTS.starter.maxApiRequestsPerMonth` — and the specs, the
  refusal message, the console captions and `tables.json` read them. What
  still states them as literals, and moves by hand with either: the docs
  (`apps/docs/api/{overview,rate-limits,usage}.md`,
  `apps/docs/docs/workspace-and-billing/billing-and-plans/overview.md`), the
  native overage screen's `const.pricing.starter`
  (`libs/native/screens/billing-overage.screens.json`, held to the code by
  `native-billing-overage-matches-the-console.spec.ts`), the `$58.50` and
  `5850` guards in `api-request-guards.spec.ts` and `report-usage/route.spec.ts`
  (each conditional on today's figures), the decision-log entry, and the page.

### 2026-11-16 — overage audit corrections: prices UP go on the page first (AGL-4227)

Each line's direction decides its order. **Price UP / band DOWN** publish on
`/pricing`, the calculator and the comparison pages before billing moves;
**band UP / new line** publish after.

| Change | Direction | Code | Waits on |
| --- | --- | --- | --- |
| Starter email: past 1,000 a month at $2.50 per 1,000, one-to-one CRM inside the 1,000 | price UP (a new charge) | `INCLUDED_EMAIL_SENDS_BY_PLAN`, `PLAN_PRICING.starter.extraEmailSendsUsdPer1k` | the page first, then production's `BILL_STARTER_EMAIL_SENDS_FROM=2026-11` (Starter's email is counted from November 2026; `BILL_EMAIL_SEND_OVERAGE_FROM` is already on for Pro) |
| Free email: a hard cap of 300 a month (account and security mail exempt) | band DOWN (a new cap) | `EMAIL_SENDS_MONTHLY_CAP_BY_PLAN`, `resolveMonthlyEmailCap` | the page first (nothing bills; the cap enforces from ship) |
| API billed per started 256 KB, every plan | price UP (meter change) | `API_BILLING_UNIT_BYTES`, `chargeApiRequestSize` | the page and the API docs first |
| Starter extra site $20 → $25, for everyone (no grandfathering) | price UP | `PLAN_PRICING.starter.extraHostMonthlyUsd`; `REPRICED_ADDONS` | the page first, then the v2 Stripe prices and `STRIPE_PRICE_STARTER_EXTRA_HOST_V2[_YEARLY]` |
| Starter CRM records stop at Pro's 10,000 | band DOWN | `maxCrmRecords` | the page first |
| Free keeps 100 people for the CRM (contacts and filed leads together); past it captures add no one | band DOWN (leads were uncounted) | `captureAdmitsPerson` | the page first: it shows Free's CRM records as "—" today |
| Retired plans' API overage → $0.50 | price UP, no subscribers | `PLAN_PRICING.{scale,advanced,agency}` | nothing (no column on the page) |

`tables.json` carries the new Starter extra-site and email cells; the
builder declares the extra-site cell ahead of the frame
(`USAGE_STALE['Extra site, per month · Starter']`), and the email row is
already declared absent from the page.

### 2026-11-24 — the per-sale fee ladder comes down: the page after billing (AGL-4245)

Starter 2% → 1% physical and 5% → 3% services and digital; Pro 0.5% → 0% and
3% → 1%; Custom 0%; the retired plans unchanged. A price DECREASE, so the
order is the reverse of a rise: the page may not quote less than billing
charges, so `/pricing` and every other live surface move once the promotion
carrying the code is in production. The code lane moved:

- **#1 `plan-entitlements.ts`:** the Starter and Pro rows.
- **#4 `LOCKED.ladder`** and **#5 `DECISION_LOG.md`**, together.
- **#6 `tables.json`:** regenerated. Until the Figma frames caught up, the
  four fee cells were declared in `FRAME_STALE_CELLS` and `FEES_STALE` with
  the frames' v4 values; those declarations are deleted now that the
  re-extracted frames carry the new rates, and the reconciliation is clean
  without them.
- `published-pricing-table-parity.spec.ts`: both fee rows were "code ahead of
  the page" until the page was republished; they are now one row each, the
  published figures equal to the code's.
- The docs that print the rates, and their generated index.

No rate lives in Stripe: the fee is computed per sale from
`PLAN_ENTITLEMENTS` and sent as `application_fee_amount` /
`application_fee_percent`, so Stripe needs nothing.

**Published 2026-11-25**, after Release v1.29.2 (which carries the code)
reached production at 00:11Z, each surface by a guarded version cut from
live, its old text asserted, then revalidated:

- `/pricing` (screen `v0clP6xQl-`): `E-p7MXQY00` → `Vf-eag8pzc` at 00:17Z
  (fees table, compare rows, mobile panels; the FAQ answer now "0–3%" and
  "1% digital and nothing on physical goods on Pro, 0% on Custom"; the
  break-even "about $3,300 a month"; and the Stripe clause "which Stripe
  bills to your own Stripe account at its standard rates"), then
  `Vf-eag8pzc` → `QciLvdt07B` at 00:26Z (the Hobby fees row reads "—" in
  both columns). Live: `QciLvdt07B`. The SEO description quotes no rate.
- The calculator variables `plan_starter` (3 / 1) and `plan_pro` (1 / 0), at
  00:25Z; `plan_rates` and `estimate_plan` carry no rate.
- The multi-site cost sheet page (`0uCIsr72VL`): `Z9gNuCRp9W` → `UP9-NIbBBM`;
  its PDF replaced in place (same media id, same URL) and its blog post's
  Aglyn rows and verdicts updated.
- `/alternatives/shopify` `Kxy4ZKodwW` → `dw5kVwMhim`,
  `/alternatives/squarespace` `VpoIAfwmlW` → `6Q1WIKjl76`,
  `/alternatives/wix` `M77YzW3k-l` → `EqKI8kY04_`,
  `/alternatives/duda` `B_6En3Oh9-` → `ANxOv_7lnp`,
  `/shop-on-your-domain` `mAV3zPLg_T` → `BA3deKu0Ih`,
  `/product/commerce` `__uaLQbhfo` → `EtIaun8bMM`,
  `/use-cases/online-stores` `XZ3Xx6oN7s` → `f43Gp_8wyu`.
- The Figma frames (marketing file): the four current Pricing frames (fee
  cells, the Hobby dash, the fees paragraph and the FAQ answer), the current
  Pricing template, the Alternatives frames (Shopify, Squarespace, Wix, Duda),
  the Online stores use-case frames at every breakpoint and the
  shop-on-your-domain campaign frame, each edited in place to the live text.
  `tools/marketing/pricing-copy/copy-*.json` were re-extracted from the four
  Pricing frames.

Revert (page only, if ever needed): point `v0clP6xQl-`'s `versionId` back at
`E-p7MXQY00` and revalidate; the code would then be below the page again.

### 2026-11-24, later — the retired plans are removed from the product (AGL-4245)

Business, Scale, Advanced and Agency were retired from sale by v4 and are now
removed outright: no workspace, comp, release flag or active Stripe price was
on one, and their 24 Stripe products were archived the same day. No price or
band a customer can buy moved, so nothing published changes. The code lane
moved:

- **#1 `plan-entitlements.ts`:** `OrgPlan` and every `Record<OrgPlan, …>`
  table lose the four rows; `RETIRED_PLANS` and `isRetiredPlan` are gone and
  `PLAN_LADDER` is Free, Starter, Pro, Custom. `normalizeStoredPlan` reads an
  old id from a stored plan, a comp or Stripe `metadata.plan` as Pro.
- **#4 `LOCKED`:** the retired pins are deleted with their rows, and
  `lib/pricing-drift.mjs` no longer lists them.
- **#5 `DECISION_LOG.md`:** the 2026-11-24 entry, titled as the Drive entry.
- **#6 `tables.json`:** regenerated by its generator if its output moved.
  The compare columns still follow the frames' shape; dropping the retired
  columns from the page and Figma is the page lane's, as before.
- The CRM suite lists in `cloud/firebase-firestore.rules`, deployed with the
  promotion that carries this.

## Enterprise has no price here, but it has bands

`PLAN_ENTITLEMENTS.enterprise` is a row of **finite fallbacks** — set at
twice the band of the old top self-serve tier (Agency, removed 2026-11-24) on
every axis it bounded, and `UNLIMITED` only where it already was (2026-09-07
decision). Every rate on `PLAN_PRICING.enterprise` is the "not for sale"
sentinel, so for a Custom deal **without a rate card** the fallbacks are
**caps**: past one the quota gates refuse, exactly as Free's do, and no add-on
is sold. They are what an agreement gets before its numbers are written down.

The numbers are written as a **per-org `entitlements.*` override** on the org
document — `resolveOrgEntitlements` honors a numeric override on every axis,
and `plan-entitlements.spec.ts` proves the precedence key by key. Provisioning
an Enterprise deal therefore has two halves: the plan, and the overrides its
agreement names. A deal provisioned with the plan alone runs at the fallbacks,
and the console's Enterprise card reads "does not currently enable everything
Enterprise can include" for anything an override set below them.

### A Custom deal with a rate card sells additions and meters usage (AGL-4233)

Since 2026-11-16 a Custom deal can carry a **rate card**, stored at
`org.entitlements.contract` (`OrgContractTerms`) and written only by the staff
doors `/api/admin/enterprise-contract` and `/api/admin/enterprise-billing`
(its optional `contract` body). With one:

- **Additions** — extra site, team seat, collaborator, dataset, POS register,
  AI credit block — are sold self-serve from Billing → Add-ons, as items on
  the deal's own subscription, at the contract's rates. Each rate defaults to
  the public Pro rate **read from code** (`defaultContractRates`:
  `PLAN_PRICING.pro`, `POS_REGISTER_ADDON_MONTHLY_USD`,
  `AI_CREDIT_BLOCK_MONTHLY_USD`), and the contract stores only the rates the
  deal negotiated, so an unnegotiated rate follows the Pro price list. The
  prices are per workspace (`aglyn_contract_{org}_{kind}_{interval}_{cents}`
  lookup keys, tagged `metadata.aglynAddonKind`), minted on first purchase.
  A card deal is charged now and granted once paid, as Pro is; an invoice
  (net-terms) deal is prorated onto its next invoice and granted now.
- **Usage past the contracted amounts** bills automatically when the card
  turns `usageBilling` on: `resolvePlanPricing` returns the contract's usage
  rates, so every quota gate meters instead of refusing, and the daily
  rollup reports it on the metered item. It starts the calendar month after
  it is turned on. **No ceiling is the default** (decided 2026-11-30): usage
  bills uncapped. Staff may set `usageCeilingMonthlyUsd` per deal; with one, a
  month never bills more than it, and when a month reaches it
  `ceilingReachedMonth` is written, the hard caps return until the month
  turns, and staff get a `billing.contractUsageCeiling` alert.
- **Usage invoices monthly, on its own invoice, whatever the contract's
  interval** (decided 2026-11-30). A monthly contract carries the shared
  monthly metered item on its plan subscription, like Pro. A YEARLY contract
  does not take the yearly metered price (which would hold a year of usage
  until renewal), and Stripe refuses a monthly item on a yearly
  subscription, so its usage rides a separate monthly subscription on the
  same customer carrying only the monthly metered price
  (`ensureContractUsageSubscription`, tagged `metadata.contractUsageOrgId`
  and deliberately without `metadata.orgId`, so the webhook's plan mirror
  skips it). The meter is keyed by customer, so the rollup's one event a
  month lands on it unchanged. It is created when staff turn usage billing
  on and re-checked on every plan-subscription event; it ends at its
  period's close when usage billing is turned off, the card is removed, or
  the contract ends.
- **Page views, media storage and form submissions** past the contract bill
  when `meteredInfraPassThrough` is on (it is by default), at cost + 30% —
  the published `METERED_BILLED_RATES_USD` — unless the deal negotiated a
  per-unit rate (`pageViewsUsdPer1k`, `mediaStorageGbMonthlyUsd`,
  `extraFormSubmissionsUsdPer1k`; empty is cost + 30%), which the rollup prices
  instead (`contractInfraBilledRatesUsd`). Off, those three stay hard caps.
- **The guard**: every rate is rated against cost + 30%
  (`FULL_USE_QUOTE_MULTIPLE`) net of Stripe's percentage fee, against what one
  unit costs at full use on that deal's own bands (`checkContractRates`). A
  rate under it **warns but is allowed** (decided 2026-11-30): the save is
  answered `contract_rate_floor` with the figures, and the same save with
  `acknowledgeBelowFloor: true` stores it with `belowFloorAcknowledged` (who,
  when, and each rate with its floor and unit cost), also in the audit entry.
  A rate whose unit cost is unbounded cannot be acknowledged.
- **The customer-side hold**: a customer's addition re-runs the whole
  contract against the quote floor (`contractAdditionFloor`) and is held for
  staff, with a `billing.contractAdditionHeld` alert, when it would miss it.
  A rate staff acknowledged is rated AT its floor there, so an addition at an
  accepted rate is never held because of that rate; it is still held for a
  shortfall staff did not accept — a base under the quote floor, a band or a
  cost that moved, a default rate that fell under its floor, or a rate
  changed since it was accepted.

Without a rate card nothing above applies: `readOrgContract` is null, and the
deal sells nothing and refuses past its bands, as before.

Workflow and action runs carry a cost since the same day —
`ORG_COGS_UNIT_RATES_USD.perRun`, derived in its docblock — and reach
`orgMonthlyCogsUsd` and the margin guard through it. No plan bills runs; the
rate is COGS, not a price, and appears on no surface a customer reads.

### Starter and Pro at the yearly price paid monthly (AGL-4286)

A third way to pay, decided 2026-12-14. It moves no figure in `PLAN_PRICING`:
it charges `basePriceAnnualMonthlyUsd` each month on a 12-month commitment.

- **#1 code:** the term is `BillingTerm` in
  `libs/aglyn/src/lib/app-utils/billing-term.ts`; nothing in
  `plan-entitlements.ts` changed, so the `LOCKED` pin did not move.
- **#2 Stripe:** `setup-stripe.mjs` mints one more MONTHLY price per plan on
  the plan's existing product, `aglyn_starter_v2_yearly_monthly` ($16) and
  `aglyn_pro_v4_yearly_monthly` ($49). Not minted live yet; minting them is a
  by-hand step. `lib/pricing-drift.mjs` reports them `unminted` until then and
  compares them exactly after.
- **#3 env:** `STRIPE_PRICE_STARTER_YEARLY_MONTHLY` and
  `STRIPE_PRICE_PRO_YEARLY_MONTHLY` on the console project. Unset, checkout
  answers 501 for that term only; monthly and yearly are unaffected.
- **Release:** `release_yearly_paid_monthly`, per workspace, off by default.
  It turns on for everyone only after the Terms of Service describe the
  commitment.
- **`aglyn.com/pricing` and the calculator:** not changed yet. They get the
  third option in the same step that turns the flag on for everyone, so the
  page never advertises a way to pay the product does not offer.
- **Figma "Pricing · Demo · Sales":** same step as the page.
- **#5 `DECISION_LOG.md`:** the 2026-12-14 entry, titled as the Drive entry.

## Make a new version FIRST, then edit it, then publish it

**Standing rule for every published surface — screens, components, layouts,
templates, emails.** Never edit the live one in place, however small the edit.
Create a new version from what is live, make the change there, publish that.

The reason is revert. With a version in between, undoing a bad publish is a
pointer move back to the previous version: instant, complete, and it needs no
memory of which cells the edit touched. Editing in place leaves nothing to go
back to, and a besigner subtree edit drops anything the edit did not carry
over — so "revert" becomes "reconstruct", against a page nobody has a clean
copy of.

Name the version after the work, the way the existing ones are named —
`Bandwidth bands and extra-site rate (AGL-2651)`, `Compare tables: cells fill
wrapped rows (AGL-2666)`. The versions panel is the only place "what shipped,
and when" is answerable, and `Copy of…` answers neither.

⛔ **A component is the one shape where the revert is not a pointer move.** The
tenant renders the component document's own `nodes`/`rootId`, so moving a
component's `versionId` changes what the editor opens and not what the site
serves. Make the new version anyway — it is what you revert *from* — but
reverting means republishing the previous version's nodes onto the document,
then announcing the revalidate. Screens are the simple case: the tenant follows
the screen's `versionId`.

## Saving the LIVE version revalidates; saving a draft does not

Saving the version a screen currently points at drops the cached pages for it
straight away — `revalidateLivePages` runs on save, not only on publish, and
its guard is exactly that identity check. Saving a DRAFT version changes
nothing live, so it correctly drops nothing.

⚠️ **This is true of the production console.** The call is made by the console
that served the page, so a save on localhost revalidates nothing in
production — which is why a fix made locally can look like it never went out.
Edit at `app.aglyn.com` when the point is to move the live page.

The revalidate is deliberately not awaited and is reported rather than
discarded: `revalidated: 0` reads the same for "nothing was routed here" as
for "the tenant refused the call", and only the second leaves the page stale
for the rest of its window.

## Checking the live page

**One request cannot tell you whether a publish worked.** The tenant render is
`revalidate = 600` with stale-while-revalidate, so the first request after the
window has passed is served the OLD copy _and_ starts the regeneration behind
it. Request, then request again: only the second answer describes what is
published. Reading the first response as the verdict makes a publish that
worked look like a publish that failed, and invites re-publishing something
that was already correct.

To read the published content without waiting on the cache at all, request the
path with a query string it has never been asked with — that is a different
cache key, so it renders fresh. Useful for deciding whether a difference is
stale HTML or stale data, which are two different problems with two different
fixes.

`curl` needs the probe header for either check. Bot protection answers an
unheadered request with a `429` and `x-vercel-mitigated: challenge`, and the
challenge page contains enough digits to make a naive grep for a price report
matches that are not there — a false positive that reads exactly like a stale
price. Send `x-aglyn-probe: $AGLYN_PROBE_TOKEN` (the token is in the repo-root
`.env`; `set -a && . ./.env && set +a`). ⛔ Do not turn bot protection off to
make a check work.

## Checking the code

```bash
npm run check:pricing-drift     # code ↔ pin ↔ Stripe, every charged price
npm run check:pricing-tables    # code ↔ the generated tables
npm run check:decision-log      # a watched value moved without a log entry
```

`check:pricing-drift` exits 2 rather than 0 when it could compare nothing — a
run that checked nothing is not a run that found nothing.

## ⚑ The pin is not a formality

`LOCKED` in `check-pricing-drift.mjs` is an independent record of what was
decided, not a mirror of the code. Editing it to make a red check go green
turns the one control that can catch a silent price change into a value that
agrees with whatever the code says.

Move it **with** the Decision Log entry, in the same commit, or not at all.
