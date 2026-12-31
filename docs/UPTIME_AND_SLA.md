# Uptime, health checks and the SLA

Enterprise order forms promise an SLA (AGL-1102). This is what exists to back
it, and — more importantly — what does not yet.

## Where this stands

**There is no uptime commitment, and there should not be one yet.** Before this
work there was no health endpoint, no probe and no history, so any percentage
would have been a number nobody could check. The plumbing is here; the
commitment is deliberately deferred to **AGL-1148**, gated on real data.

If someone needs a figure for a deal before then, the honest answer is that we
measure availability and will commit to a number once there is a quarter of it
— not a percentage invented to close the deal.

## Health endpoints

```
GET  https://app.aglyn.com/api/health          console
GET  https://demo.aglyn.app/api/health         tenant runtime
GET  https://app.aglyn.com/api/health/backups  Firestore backup state (AGL-1490)
GET  https://app.aglyn.com/api/health/signup-volume
                                               org-creation VOLUME, refusals,
                                               and the signup DROUGHT
                                               (AGL-1536, AGL-1907, AGL-2583)
GET  https://app.aglyn.com/api/health/signups  the OLD path for the line above,
                                               still served (AGL-2583)
GET  https://app.aglyn.com/api/health/rate-limits
                                               rate-limiter fallbacks (AGL-1693)
GET  https://app.aglyn.com/api/health/billing  Stripe webhook delivery (AGL-1924)
GET  https://app.aglyn.com/api/health/error-beacon
                                               console beacon liveness (AGL-1923)
GET  https://aglyn.com/api/health/error-beacon tenant beacon liveness (AGL-1923)
GET  https://app.aglyn.com/api/health/crons    scheduled-job liveness (AGL-1955)
GET  https://app.aglyn.com/api/health/server-errors
                                               uncaught server-error RATE, both
                                               deployments (AGL-1921)
GET  https://aglyn.com/api/health/render/marketing
                                               marketing home RENDERS (AGL-2486)
GET  https://demo.aglyn.app/api/health/render/site
                                               a tenant site RENDERS (AGL-2486)
GET  https://app.aglyn.com/api/health/auth-doors
                                               can a person still get IN —
                                               password SIGN-IN (AGL-2583),
                                               password recovery, the
                                               verification link, Google, SSO,
                                               passkeys (AGL-2586), and whether
                                               the verification mail was
                                               DELIVERED (AGL-2673)
GET  https://app.aglyn.com/api/health/journeys
                                               create + publish stay AUTHORIZED,
                                               published cache drops land
                                               (AGL-2586), a stranger really did
                                               SIGN UP, and App Check still
                                               admits real visitors (AGL-2715)
GET  https://aglyn.com/api/health/funnel       contact / sales / demo forms still
                                               ACCEPT and ROUTE a lead (AGL-2586)
GET  https://app.aglyn.com/api/health/pages[?site=<host>,…]
                                               published sites render REAL pages,
                                               fresh — the render monitor's
                                               verdict per site (AGL-3580)
HEAD <any>                                     the SAME probe and status as GET
```

The last three are JOURNEY checks rather than component checks, and the
distinction is the whole of AGL-2586: every endpoint above them can be green
while nobody can get in, nobody can publish, and every lead the site collects
is dropped on the floor. The endpoints themselves still write nothing — they
assert reachability and authorization without committing, and serving one
creates no account, org, site, screen or lead.

⚠️ The one exception is not the endpoint but what it reports. `signupCanary`
relays a marker stamped by a scheduled job that DOES create a real account and
a real org on production and then deletes them (AGL-2715). Reading the health
door never triggers that; the walk runs on its own schedule. Its orgs are
excluded from the signup counters by `isSignupCanaryOrgSlug`, and removing that
exclusion makes the canary manufacture the drought it is meant to watch.

What each one asserts, and what it deliberately does not, is in the docblocks:
`apps/console/app/api/health/auth-doors/auth-doors-probe.ts`,
`apps/console/app/api/health/journeys/journeys-probe.ts` and
`apps/tenant/app/api/health/funnel/funnel-probe.ts`.

### The doors — what `/api/health/auth-doors` asserts

| Check | Green means | Goes red when |
| --- | --- | --- |
| `passwordSignIn` | Identity Platform refuses a sign-in for an address that cannot exist — so the endpoint is reachable, the public key and App Check are accepted, and the **password provider is still enabled**. With a probe identity configured, it also signs in for real | the password provider is switched off (`provider-not-configured`) — which locks out every customer who uses an email and a password — the key or App Check is rejected, nothing answers, the absent account is *admitted*, or the configured probe identity cannot sign in. `probe-throttled` is **green**: Identity Platform blocked the probe's own server address (`TOO_MANY_ATTEMPTS_TRY_LATER`), which customers never sign in from, so it says nothing about them — only that this sweep could not see whether the provider is on |
| `passwordReset` | the reset link is built on an allowlisted console origin, email is configured, and the redemption endpoint refuses an invalid code | the console URL is malformed or non-TLS, the resolver starts honoring request-supplied origins, email transport is unconfigured, or `accounts:resetPassword` stops answering |
| `emailVerification` | the link mint path answers, the AGL-1112 rewrite still lands on a console handler URL carrying the code, redemption refuses an invalid code, and **the auto-send cooldown admits a first arrival** — asked on a uid nothing has seen before, which is the question a brand-new account asks | the mint answers anything but `auth/user-not-found` for an unclaimable address, the rewrite drifts off our origin or drops the code, `accounts:update` stops answering, or the cooldown refuses a uid it has never seen (`auto-send-suppressed`) or cannot be asked at all (`auto-send-gate-unavailable`) |
| `verificationDelivery` | of the accounts created in a settled trailing window that were owed a verification link, **at least one carries a delivery event**. The only OUTCOME check of the seven: the arm above asserts a send is possible, this one asserts a mail was recorded | not one of at least 3 sampled accounts has a verification delivery event, with other mail to those same accounts still being recorded (`verification-delivery-missing`) or with nothing recorded at all (`no-delivery-events`); the account listing is refused (`accounts-unavailable`); a delivery-log read fails rather than comes back empty (`delivery-log-unavailable`) |
| `googleOauth` | Identity Platform builds a Google authorization URL for the console origin, carrying a client id | the provider is disabled or its client id was removed (`OPERATION_NOT_ALLOWED`), the console origin fell off the authorized-domain list (`INVALID_CONTINUE_URI`), App Check refuses, or the web API key is rejected |
| `sso` | the per-org GCIP tenant pools list, and a bounded sample still carries an enabled SAML or OIDC provider | the tenant manager stops answering — which locks out every enterprise customer at once — or a sampled pool's provider config was deleted or disabled |
| `passkey` | the console origin resolves to a relying-party context and a discoverable-credential challenge can be issued | the deployment's workspace domain is wrong, which `400`s every registration and every sign-in and is otherwise invisible |

The `sendGate` arm is the only clause here that is OURS rather than a
provider's, and it is the only one whose refusal is invisible (AGL-2668). For
three days in September 2026 every clause above was green while no new account
received a verification mail: the cooldown in front of the send refused first
arrivals, and a suppressed send is answered `200 {alreadySent: true}`, which
renders the ordinary "we sent a verification link" screen. No error, no failed
request, no delivery row to be missing from. The uid must be fresh on every
probe — reused, it asks whether a REVISIT may send, which is the case the
cooldown exists to refuse, and would read green precisely when the door is shut.

`verificationDelivery` is the other half of that lesson (AGL-2673). `sendGate`
proves the send was ALLOWED; everything after it — the transport, the provider,
the address, the inbox — was watched by nothing, so a provider outage, a
suspended sending domain or a template that throws while rendering was
invisible to every check on the board. This arm asks the outcome instead: of
the accounts created in a settled trailing window, how many carry a
verification delivery event.

- **Accounts created** come from Identity Toolkit `accounts:query` sorted on
  `CREATED_AT`, one bounded page, the same read `check-funnel-conversions.mjs`
  makes — the system of record, with no processing lag and no analytics vendor
  in the path. Only accounts with the **password** provider count: a Google
  account arrives already verified and an SSO account lives in a per-org pool
  this listing never returns, so counting either would manufacture a drought
  out of mail that was correctly never sent.
- **Delivery events** come from the per-recipient log the staff user page
  reads, matched on the `email-verification` send tag.
- **The window is a day, ending 15 minutes ago.** A delivery row is written by
  a provider webhook, so an account created a minute ago has none yet and
  grading it would report an outage every time somebody signs up.

**It is a DROUGHT detector, and that is the whole design.** The check named
"signups" measured an abuse FLOOD, so zero signups was its healthiest possible
reading and it stayed green through three days of every account being refused
(AGL-2583). A drought needs a denominator and a floor: below **3** sampled
accounts the arm answers `not-enough-accounts` — an explicit unknown carried in
the body beside the counts, never a silent pass — and a window with no signups
in it can never read as healthy.

**An absent delivery row is not proof that nothing was sent,** and the verdict
says so rather than dropping the log's own caveat on the way. Two clauses carry
it. With `RESEND_WEBHOOK_SECRET` unset nothing can be recorded at all, so the
arm reports `delivery-feed-not-configured` and has no opinion — otherwise every
self-host and every preview deployment would report a total mail outage. And
the two red codes name what was OBSERVED rather than the conclusion:
`verification-delivery-missing` is the strong one, where other mail to those
same accounts IS being recorded and the feed is therefore demonstrably alive,
while `no-delivery-events` is the weak one, where the delivery feed itself is
still a candidate cause and is the first thing to rule out. Both are red,
because a feed that records nothing is an outage of the only thing that can see
mail leave the building.

⚠️ **This arm needs `RESEND_WEBHOOK_SECRET` in the CONSOLE's environment**, not
only in whichever deployment Resend posts its webhook to. Without it the arm
answers `delivery-feed-not-configured` forever, which is a check that cannot go
red. `curl -s https://app.aglyn.com/api/health/auth-doors` shows which state it
is in on the first request after a deploy.

Forced failure, to prove the alert path: set
`VERIFICATION_DELIVERY_MIN_ACCOUNTS=0` in the console's Vercel env. Every
window is then graded, so an ordinary quiet one reports red → expect the
Slack `#ci` post → unset. It sends no mail and breaks mail for nobody.

Every probe that reaches a provider is a question whose answer is a known
refusal: the mint asks about an address at `.invalid`, a TLD RFC 2606 reserves
so it can never be registered, and the redemption probes present a code that is
not a code. A refusal is the *success*, the same trick the root check plays on
Firestore. The delivery arm is the exception and has to be — an outcome cannot
be established from a synthetic subject — but it still creates nothing and
sends nothing, and only counts come back out of it. One sweep is memoized for
five minutes per instance, fifteen for the delivery arm.

**The body carries codes, never messages,** and that matters more here than on
the siblings: the Identity Platform surfaces behind these probes return the
OAuth **client secret** and the password-hash **signer key**, and a tenant id
names a customer. Every verdict is computed from booleans and counts in
`auth-doors-verdict.ts`, which cannot be handed a string a provider wrote.

#### What it deliberately does NOT assert

- **A real Google, SAML or passkey login.** We cannot hold a Google session, a
  customer's IdP assertion, or an authenticator's private key. These assert
  reachability and authorization — the step the browser takes first, answered
  by the same configuration the real handshake depends on. That is how OAuth
  actually breaks.
- **That a password-reset mail leaves the building.** Firebase's
  email-enumeration protection refuses to distinguish a missing account from a
  present one — measured on the live project, `generatePasswordResetLink` for
  an address that does not exist returns `auth/internal-error`, not
  `auth/user-not-found` — so there is no negative case to probe with.
- **A full round trip through a redeemed code.** Same reason: following a real
  verification link end to end needs an account whose address we control.
- **A customer's own identity provider.** Theirs, not ours to probe.
- **That any PARTICULAR person got their verification mail.** The
  `verificationDelivery` arm is a drought detector, not a per-account audit: it
  fires when not one of a sampled window's accounts has a delivery event, so a
  partial failure — one domain rejecting, half the sends bouncing — passes it.
  Raising it to a coverage RATIO needs a denominator this platform does not yet
  produce in a day; at single-digit volume a ratio threshold measures noise.
- **That a mail reached an INBOX.** A delivery event is the provider saying it
  handed the message over. Spam foldering, a silent enterprise filter and a
  forwarding loop all look like a delivered message from here.

**If a probe identity is ever added** it is a decision about production, not a
side effect of adding a check, and it is not made here. It would need: a
dedicated account on a domain we control, exempt from metering and from every
funnel metric, reaped on a schedule; its address named by an environment
variable in the repo with the value in the secret store, exactly as
`AGLYN_PROBE_TOKEN` is handled; and its own line in the table above saying what
the extra coverage buys.

### The journeys — what `/api/health/journeys` grades

Five checks, and they fail for unrelated reasons. Read which one carries a
`code` before acting: the monitor is named for first-run journeys, but two of
the five say nothing about whether a customer is affected.

| Check | Green means | Goes red when |
| --- | --- | --- |
| `create` | creating a workspace, a site and a screen stays authorized — asserted without committing anything | the create path refuses or stops answering |
| `publishRules` | every publish path a customer can take is still authorized | a publish route refuses, or a rule leaves a path uncovered |
| `publishAnnounce` | published cache drops are landing rather than piling up in the outbox | entries go pending, stale or stalled |
| `signupCanary` | a scheduled walk really did create and verify an account on production, recently, and cleaned up after itself | `signup-walk-failed` — **a stranger could not sign up**, `failedStep` names where; `canary-left-residue` — the walk passed but left an org behind; `canary-stale` / `canary-unavailable` — the WALKER did not report |
| `appCheckAttestation` | App Check's allow rate on `identitytoolkit.googleapis.com` over six hours is at or above 75% across at least 20 requests (native Simulator and emulator test builds cannot attest, so the floor leaves room for their denials) | attestation is refusing real visitors, which breaks sign-up and sign-in for everybody |

⛔ **`canary-stale` is not a signup outage.** It means the scheduled walker did
not report, which is a CI condition. Check the "Signup canary" workflow's run
history before touching the product — and read the history, not the cron
expression: GitHub drops most scheduled runs, so an hourly ask delivers closer
to every three hours (AGL-2723). The staleness window is six hours for exactly
that reason, and widening it costs nothing, because a walk that CANNOT sign up
fails and still writes its marker as `signup-walk-failed`.

⚑ Cross-check before escalating: **Signups** is a separate monitor counting real
attempts. If this endpoint is red while Signups is green, no visitor is being
refused.

### The funnel — what `/api/health/funnel` grades

| Check | Green means | Goes red when |
| --- | --- | --- |
| `intake` | every gate `/api/forms/submit` clears before its first write says yes — the alias resolves to a host, no platform, org or host lockdown is refusing visitor writes, the monthly submission quota and the abuse ceiling both have room — and somebody would be told a submission arrived | a gate refuses (`submissions-paused`, `quota-exhausted`, `abuse-ceiling-tripped`), no host is configured or the alias resolves to nothing (`not-configured`, `host-unresolved`), the notification would reach nobody (`no-notification-recipient`), or none of it could be determined (`intake-unavailable`) |
| `routing` | the site's LIVE lead surfaces — published, non-retired forms declaring `routing.lead` — number exactly `required`, and each still carries the design it published, records an opt-in the submit route's own reader can read, and is filed under a campaign | there are fewer than expected (`lead-forms-below-floor`), there are more (`lead-form-expectation-stale`), one is faulty (`forms-misrouted`, with `faults` counting `design-missing`, `consent-undeclared`, `consent-unreadable` and `campaign-unlinked`), or the forms read failed (`routing-unavailable`) |

**The graded set is the LIVE funnel, and two exclusions decide it** (AGL-2672).
A retired form leaves, which is what retiring one is for. A form with **no
published version** leaves as well: it has no design to place, no fields
derived from one, and no page can render it, so grading it reports about a
surface no prospect can reach — which is how a single unpublished form took the
whole funnel red (AGL-2669). That exclusion is safe only because it is one-way.
Nothing clears `versionId`, so a form cannot leave the set by losing its
publication; a form that **was** published and whose design is now gone stays
graded and reports `design-missing`, which is a real outage — every page
placing it falls back to whatever it drew inline, and for a form built as an
entity that is an empty form answering `200`. `unpublished` is reported beside
`leadForms` so the count reconciles with the console's forms list.

**`required` is graded in both directions, and it is hand-set on purpose.**
`AGLYN_FUNNEL_MIN_LEAD_FORMS`, defaulting to the three forms AGL-2586 names.
The surplus over it is exactly how many forms may stop routing before a count
can notice, so an expectation sitting below the truth is not a weaker check —
it is a check that is not running, and it is silent for as long as that lasts.
It is deliberately **not** derived from the forms in front of it: an
expectation that tracks its own subject agrees with every reality it could be
handed and can never fail. So a funnel carrying more live lead surfaces than
the number is red too, under its own code, and the repair is to make the number
say what the funnel now is — the same reasoning that grades an unconfigured
render canary as `not-configured` rather than as healthy.

**A red now reaches a person.** The `Uptime probe` workflow watched every
endpoint above for weeks and told nobody — its own header says *"the run
history IS the record"*, which is exactly how `/api/health/crons` answered 503
for fifty-one hours unread. It now posts a failing run to Slack `#ci`
(`tools/scripts/report-uptime-red.mjs`, AGL-2586), the same channel Main Gate's
red goes to. A journey failure leads with the journey rather than the endpoint,
because a degraded subsystem and "nobody can publish" must not read the same in
the first line. It does NOT dedupe: this probe grades a moment rather than a
sha, so two consecutive failing runs are two samples of an outage that is still
happening. A subsystem 404 while its target's root is up is a pending promotion
and is never reported. Prove the path without an outage by dispatching the
workflow with `test_notification` — the message labels itself as a test in every
stream a reader can land on.

:::caution `HEAD` is not a liveness shortcut any more
It used to return a hardcoded `200` and "touch nothing", which made every one
of these a check that **could not go red** for the monitors most likely to use
it. `healthHeadOf(GET)` now runs the same probe and returns the same status
and headers, minus the body; the per-route memo is what keeps that cheap.
:::

```json
{
  "status": "ok",
  "service": "console",
  "checks": { "firestore": { "ok": true, "ms": 105 } },
  "commit": "b04842011",
  "environment": "production",
  "region": "iad1",
  "at": "2026-08-02T22:40:43.593Z"
}
```

**The status code is the contract.** `200` when healthy, `503` when any check
fails. Most uptime monitors read nothing else, so a degraded dependency must
not be a `200` whose body says "degraded" — a body nobody parses is not a
signal.

Three properties these have to keep, each a way health checks routinely lie:

| Property | Why |
| --- | --- |
| Never cached | A cached check returns `200` from the edge while the origin is on fire, and the graph stays green through the outage. `force-dynamic` plus `no-store`. |
| Checks a dependency | "The function booted" is a fact Vercel already knows. Firestore is what actually takes us down, so that is what gets touched. |
| Bounded cost | Public and unauthenticated, so an unthrottled dependency check is a free amplifier. The probe result is memoized for 15s per instance. |

The probe reads a document that deliberately does not exist. A missing document
is a *successful* read: it proves credentials, network and the API all work,
needs no fixture, and returns almost nothing.

:::warning Reserved document ids
The probe id must **not** match `__.*__`. Firestore reserves that pattern, and
a read of one fails with `INVALID_ARGUMENT` before rules are ever consulted.
This is not theoretical: `probe-public-read.ts` used `__console-health-probe__`
and had therefore never worked — the diagnostic built to tell an App Check
rejection apart from a rules denial was reporting "likely offline" every time.
Found only by running the same pattern here and getting a 503 out of a healthy
database. A leading **or** trailing double underscore alone is fine; it is the
pair that is reserved.
:::

## The status pages — there are TWO, and they are not redundant

| | Where | Job |
| --- | --- | --- |
| **https://docs.aglyn.com/status** | `aglyn-docs`, our Vercel | the branded page: live per-service detail, read from the visitor's own browser |
| **https://stats.uptimerobot.com/7NGEl81zvD** | UptimeRobot, off our infrastructure | the always-up fallback: the only surface that can speak during a Vercel-wide or DNS outage |

:::danger Neither one is "the" status page, and knowing which fails when is the point
`aglyn-docs` is a separate Vercel **project** from the console and the tenant
runtime, so a Firestore outage or a broken console deploy leaves the docs page
up and reporting the failure — which is the whole job. But separate project is
not separate **platform**, and `docs.aglyn.com` is not a separate **DNS zone**:

| Failure | `docs.aglyn.com/status` | UptimeRobot page |
| --- | --- | --- |
| Firestore outage | survives, reports it | survives |
| console/tenant build broken | survives, reports it | survives |
| Vercel platform or region outage | **dies with them** | survives |
| `aglyn.com` nameserver failure | **dies** | survives |

So the Aglyn-hosted page's job is branding, detail and **linking to the other
one** — not being the source of truth during an outage. A status page hosted on
the infrastructure it reports on is theatre; this one is honest only because
there is somewhere else to go when it is gone.
:::

### What `docs.aglyn.com/status` actually checks

Nothing, unless `DOCS_STATUS_TARGETS` is set on the `aglyn-docs` Vercel
project — and for weeks it was set on no scope at all, so the page shipped
reading *"not configured to check any services"* while `/pricing` pointed
customers at it (AGL-2411 found it, AGL-2496 fixed it). Set 2026-08-24, first to
five targets, then narrowed to three, then widened to **six** on the call the
same evening:

| Card | Origin | Path | Asserts |
| --- | --- | --- | --- |
| Console | `app.aglyn.com` | `/api/health` | Firestore reachable from the console runtime |
| Published sites | `aglyn.com` | `/api/health/render/site` | a real tenant page server-renders to a non-empty node tree |
| Site delivery | `aglyn.com` | `/api/health` | Firestore reachable from the tenant runtime |
| Marketing site | `aglyn.com` | `/api/health/render/marketing` | the same render check, for `cname--aglyn.com` |
| Billing | `app.aglyn.com` | `/api/health/billing` | the Stripe webhook destination is enabled and deliveries are landing |
| Scheduled jobs | `app.aglyn.com` | `/api/health/crons` | every cron job stamped its beat inside its own schedule + grace |

**Six, and the page's explainer is what makes six legal.** The middle state of
that history is the lesson: a first cut added Billing and Scheduled jobs while
the shipped explainer still told the reader that *"internal subsystems —
scheduled jobs, backups, billing and abuse controls — … are not shown here"*, so
the page contradicted itself and was narrowed back to three. **The env var must
not out-promise the page, and the page must not out-promise the env var.** The
explainer now names billing and scheduled jobs as shown, says plainly that
neither is part of serving, and disclaims only what is genuinely absent —
backups, abuse controls, the error beacon.

**Why `Site delivery` and `Published sites` are both cards, and are not
duplicates.** The render canary resolves ONE subject site (`demo`) internally.
If that single workspace's content breaks, `render/site` goes red and would
otherwise tell every customer that published sites are down. The plain tenant
liveness card is the disambiguator: both red is a platform event, `sites` red
and `delivery` green is our sample page, not their site.

:::caution Five things that will bite whoever edits this value
1. **The grammar is `name|label|origin|description|path`, comma-separated.** A
   comma **in a description** does more than truncate the description: every
   field after it shifts, so the entry loses its `path` and silently falls back
   to `/api/health` — the card then probes the wrong endpoint and reads green.
   Measured, not assumed: `…|Payments, invoices and subscription updates|/api/health/billing`
   parses to `desc="Payments"`, `path="/api/health"`. Parse a candidate value
   through `parseTargets` from `apps/docs/src/status-model.ts` before setting
   it, and assert the **probe URLs**, not just the card count.
2. **Docusaurus bakes it at BUILD time** into `customFields`. Setting the
   variable without redeploying `aglyn-docs` changes nothing.
3. **Unset must keep meaning OFF, never ours** (AGL-2124). Do not "fix" a
   self-hoster's blank page with an Aglyn default; their build would print our
   uptime as theirs during their outage.
4. **`backups` must not become a card.** It LATCHES by design — degraded until
   a bad restore point is gone, because a missing backup is a condition rather
   than an event — and it spent four and a half days red while backups were
   healthy (AGL-1843, still open). A customer-facing page that reds for that is
   one customers learn to scroll past.
5. `signups`, `rate-limits` and `error-beacon` are deliberately **not** cards
   either. `rate-limits` fails soft, so a degraded window changed nothing a
   customer could see — and publishing it announces when our abuse controls
   were weakest. `signups` degraded means we suspect a signup farm. The error
   beacon watches our own telemetry: if it is dead we are blind and the
   customer's site is fine.
6. **`server-errors` is the one genuinely arguable case** (AGL-1921), and the
   argument is not settled here. FOR: unlike every entry in 4 and 5, a spike is
   customer-visible by definition — it counts requests that returned a 500 to
   somebody. AGAINST: it aggregates BOTH deployments, so a console-only spike
   would red a card customers read as "my published site is down", which
   overstates it. If it becomes a card, split the verdict by
   `checks.serverErrors.byService` first so the page can say WHICH. Until then
   it is watched by the probe and the external monitor, which page us without
   telling a customer their site is broken when it is not.
:::

`DOCS_STATUS_FALLBACK_URL` is the second variable this page reads. It prints
the "if this page will not load, check the independent monitor" paragraph with
the URL spelled out in full — the one link here written to be useful from a
screenshot or a cached copy, because the moment it is needed is the moment this
page will not render. Same rule as everything else: **unset prints nothing**, so
a self-hosted build never tells an operator's customers that Aglyn is up while
their own platform is down.

Verify it from a browser, not curl — `aglyn-docs` runs Bot Protection at
Challenge and answers an anonymous `curl` with **429**. The page stamps
`data-status-overall` on the summary and `data-status-target` /
`data-status-verdict` on each card, so the assertion is a DOM read, and a page
carrying **zero** `data-status-target` nodes is the unconfigured failure above.

### The external monitors (UptimeRobot, free tier)

**Fourteen** keyword monitors, keyword `"status":"ok"`, `ALERT_NOT_EXISTS`, 5-minute
interval, email to the operator's mailbox (the three added on 2026-09-04 are email-only;
the earlier eleven also page SMS and voice). Read from the status page's own monitor-list
API on 2026-08-24 rather than transcribed from memory — this list said *five*
for most of that day, because five more were created after it was written:

| Monitor | Created (UTC) |
| --- | --- |
| Console | 08:10 |
| Marketing site | 08:11 |
| Published sites | 08:13 |
| Billing | 08:14 |
| Scheduled jobs | 08:16 |
| Tenant runtime | 09:10 |
| Backups | 09:12 |
| Signups | 09:31 |
| Rate limiting | 09:32 |
| Error beacon (console) | 09:33 |
| Server errors | 2026-08-25 15:00 |
| Sign-in doors | 2026-09-04 22:55 |
| First-run journeys | 2026-09-04 23:07 |
| Lead forms | 2026-09-04 23:09 |

**Marketing site and Published sites watch real pages (AGL-3580).** Marketing site reads
`https://app.aglyn.com/api/health/pages?site=aglyn.com`, Published sites
`https://app.aglyn.com/api/health/pages?site=<client host>,<client host>` with the two
client sites the render monitor's `RENDER_MONITOR_PAGES` names (the monitor's own
configuration holds the hosts; this public document does not).
Until 2026-10-05 they read `/api/health/render/{marketing,site}` on the tenant, which build a
node tree in a route handler and never draw a page; both stayed at 100% through the two
outages that day in which every fresh page hung. The pages door publishes the render
monitor's verdict instead (see [Uncached renders](#uncached-renders)), which an UptimeRobot
free-tier monitor can read without the firewall bypass header it cannot carry.

Sign-in doors watches `/api/health/auth-doors`, First-run journeys `/api/health/journeys`,
Lead forms `aglyn.com/api/health/funnel`. The same evening **Signups** was repointed from
`/api/health/signups` to `/api/health/signup-volume` — the old path grades an abuse flood and
read green through three days of every signup being refused (AGL-2583).

```bash
# The count and the names, unauthenticated. `url` is null in this payload —
# the public API exposes the NAME and not the target, so a name is the only
# thing anything can assert on. Name new monitors accordingly.
curl -s https://stats.uptimerobot.com/api/getMonitorList/7NGEl81zvD |
  node -e 'const j=JSON.parse(require("fs").readFileSync(0));
    console.log(j.psp.totalMonitors); for (const m of j.psp.monitors) console.log(m.name)'
```

**The table above is checked, not merely written** (AGL-2593).
`npm run check:uptime-monitors` parses this section's table for the expected
names, fetches that same public list, and is red when a documented monitor is
missing from the account, when the account holds a monitor this table does not
name, or when any monitor's `statusClass` is not `success`. It prints every
monitor with its 30-day ratio and last downtime, so a run's output is also the
answer to whether any of them has been red. An unreachable list is exit 2,
never a pass. It runs every morning in the `External facts` workflow beside
`check:external-facts`, and its parser and comparator
(`tools/scripts/lib/uptime-monitors.mjs`) have a `node --test` suite in
`tools-guards.yml` that also pins the checked-in fixture
(`tools/scripts/fixtures/uptime-monitor-list.json`) to this table. So rename,
add or remove a monitor in the dashboard and edit this table in the same
sitting — either side alone goes red — and refresh the fixture from the
`curl` above when the set changes, or the guard reds on the next push.

The same payload also carries `createdAt`, `statusClass` (`success` = up),
`lastDowntime` (`{date, duration, reason}`) and 30/90-day ratios per monitor —
which is the whole unauthenticated health check, and the only place a past
window's START time can be read back. Cloud Logging cannot be trusted for that
bound unless the query is a RANGE: a `--limit` truncates to the newest N and
makes the oldest survivor look like the beginning of the incident.

✅ **`server-errors` now has a monitor.** Uptime check
`server-errors-app-aglyn-com-api-health-server-errors-status-ok-u6GLENjkYKg`
(900s, three regions, `$.status == "ok"`, `validateSsl: true`) and policy
`alertPolicies/16393806930883434684` on the one channel. Before this the
endpoint was live and graded, the 15-minute GitHub probe read it, and nothing
emailed anyone when it went red — the GitHub probe only records.

🔴 **The one gap that matters now is the notification channel itself.** See
[The channel is unverified](#the-channel-is-unverified) below. Every policy
counted in this document points at it.

✅ **All fifteen checks send the firewall bypass header, and none of them
depends on an accident any more.**

`marketing-home` and `customer-site` read 0% from 2026-08-21 to 2026-08-28
while both sites were healthy. They request a bare `/` on `aglyn.com` and
`demo.aglyn.app` and received a **429 Vercel Security Checkpoint**:
`bot_protection` is `active` with action `challenge` on **both** Vercel projects
— `aglyn-tenant` from 2026-08-21T06:23Z, `aglyn-console` from 06:48Z, which is
the hour the two checks went to zero — and an uptime checker cannot answer a
challenge.

`tools/scripts/probe-uptime.mjs` had already hit this and already solved it: it
sends an `x-aglyn-probe` header carrying `AGLYN_PROBE_TOKEN`, matching the
Vercel rule named **"CI and uptime probe bypass"** (same header, same token, on
both projects). The GitHub probe was given that header; the GCP checks never
were.

Proven rather than inferred, against the live sites:

| request | `aglyn.com/` | `demo.aglyn.app/` |
| --- | --- | --- |
| without `x-aglyn-probe` | 429 | 429 |
| with `x-aglyn-probe` | 200 | 200 |

**Why all thirteen carry it now, not just the two that were failing.** The
other eleven were green only because every one of them requests an
`/api/health*` path that a rule written for a *different* purpose happens to
exempt — "Health endpoint bypass" (`path` prefix `/api/health`) on
`aglyn-tenant`, "Machine traffic bypass" on `aglyn-console`. That is luck, not
coverage: narrowing either rule would have taken all eleven dark at once, and
the resulting silence would have read as health.

**If you are editing those two firewall rules, these are the checks standing on
them** — all eleven now hold a second, independent bypass, so the blast radius
of such an edit is zero rather than total:

- `aglyn-tenant`, "Health endpoint bypass": `tenant-health`,
  `beacon-heartbeat tenant`
- `aglyn-console`, "Machine traffic bypass": `console-health`,
  `console-imaging`, `backup-state`, `billing-webhook`, `rate-limits health`,
  `scheduled-jobs`, `signup-volume`, `server-errors`,
  `beacon-heartbeat console`

**The fix belongs on the GCP side, never the firewall side.** Do not add a path
bypass for `/` — that exempts the homepage from bot protection to make a
monitor green, trading a real control for a green dashboard. Uptime configs
take the header directly, and `maskHeaders` makes the value write-only (it
reads back as `******`):

```jsonc
// PATCH each config, updateMask=httpCheck.headers,httpCheck.maskHeaders
{ "httpCheck": { "headers": { "x-aglyn-probe": "<AGLYN_PROBE_TOKEN>" },
                 "maskHeaders": true } }
```

⚠️ **The two policies fired once each when this started and were silent for the
next seven days.** A log-match or threshold policy reports the *transition*, so
a monitor that has been red since last week is indistinguishable from one that
has been green, unless you read the pass rate. That is what
[Verifying the monitor yourself](#verifying-the-monitor-yourself) is for, and it
is why "no alerts lately" is not a status report.

⚠️ **The monitor set and the card set are still not identical**, in both
directions now. `Site delivery` (`aglyn.com/api/health`) is a card with no
monitor — though `Tenant runtime` may already be it, and the public API cannot
say, because it returns `url: null`. Confirm from the UptimeRobot dashboard
before creating a duplicate. 40 free slots remain either way. Do not close the
gap the other way by dropping the card — the card is what tells a reader that a
red `Published sites` is our sample workspace rather than their site.

⚠️ **`Backups` will page for days at a time, by design.** That check LATCHES —
degraded until a bad restore point ages out — and it has already sat red for
four and a half days while backups were healthy (AGL-1843, still open). It is
correctly *not* a status-page card for that reason; it is now an emailing
monitor, which is the same fatigue risk pointed at whoever is on call. Tune or
mute it there, not by weakening the check.

**Keyword and not plain HTTP, deliberately.** A plain HTTP monitor passes a 200
whose body says `"status":"degraded"`, which is precisely the shape of the
fifty-one-hour false green this file records further down. Do not "simplify" one
of these back to an HTTP check.

Free-tier facts, so nobody re-litigates them: **50 monitors** (fourteen used),
5-minute floor, keyword/ping/port/DNS/heartbeat all free, **one public status
page free** at `stats.uptimerobot.com/<id>`. Paid: custom domain (Solo,
$144/yr — this is what `status.aglyn.com` on UptimeRobot would cost), branding
removal (Team, $468/yr), Slack (Solo), webhooks (Team), SSL-expiry monitoring.
The REST API is on every plan at 10 req/min, and the status page's own
`stats.uptimerobot.com/api/getMonitorList/<id>` is unauthenticated and sends
`Access-Control-Allow-Origin: *` — so a browser page can read live monitor state
with **no key and no env var**. It is undocumented; treat an unreadable answer
as unknown, never as green.

:::warning Its "100.000%" is not an uptime figure, and must never be quoted as one
The UptimeRobot page prints an availability percentage. The monitors were
created 2026-08-24, so that number is measured over hours, and its own
`dailyRatios` are `0.000`/no-data for every earlier day. **This file's whole
position is that we do not publish a number we cannot measure over time**
(AGL-1148), and `/pricing` was already selling an SLA that does not exist
(AGL-2411 F2). Linking the two pages is fine; letting a sales conversation
quote that percentage is the exact failure both issues are about. The status
page's link says so in its own copy — it calls it a second opinion on
reachability, "not a service level we have committed to".

⚠️ The monitor **names** carry the health-route paths (`Keyword on
app.aglyn.com/api/health/billing`), and a free-tier status page cannot be
`noindex`ed. Those endpoints are public and unauthenticated by design, so this
is disclosure rather than exposure — but renaming the monitors to the card
labels costs nothing and reads better to a customer.
:::

### How the docs page reads, and what it refuses to say

It reads the health endpoints **live from the visitor's browser**, which is why
those endpoints send `Access-Control-Allow-Origin: *`. Without it the browser
blocks the read and every service renders as unreachable on a perfectly healthy
day. The body is already public and carries no secrets, so opening it costs
nothing.

It deliberately shows **no uptime percentage and no history** — nothing stores
samples yet, and inventing "99.9%" from one successful fetch is how a status
page loses its credibility. It also says "unreachable from your browser" rather
than "down", because from a browser a real outage, a DNS failure and a local
network problem are indistinguishable.

`operational` is reachable from exactly one shape: HTTP 200 carrying our own
`{"status":"ok"}`. Everything else — a 5xx, a 200 whose body claims `degraded`,
a bot-protection interstitial, a redirect, an unparseable body, a timeout —
lands in `degraded` or `unknown`, never in green. Each of those branches has
been driven against the real page in a browser and watched to paint the right
colour (AGL-2496); the rules themselves are pure functions in
`apps/docs/src/status-model.ts` with a spec beside them.

### `status.aglyn.com`

Claimed, and pointed at `aglyn-docs` as an **alias** — the host serves the
build, it does not redirect to `docs.aglyn.com`. `status.aglyn.com/status` is
therefore a live copy of `docs.aglyn.com/status`, and before the rules below
every other route in the build was live on the second host too: measured
2026-09-01, `status.aglyn.com/enterprise/uptime-and-status`, `/getting-started`
and `/sitemap.xml` each answered `200` at that URL.

**Two surfaces competing to be "the status page" is the failure mode to avoid**
— the footer of every marketing page, the `/pricing` FAQ and AGL-2411 F2 all
name `docs.aglyn.com/status`, so that is the URL search engines have to end up
holding.

`apps/docs/vercel.json` settles it without a domain change:

- `/` on the status host redirects to `/status`, so the bare hostname still
  lands on the page it is named for.
- Every other path on the status host is a **301 to the same path on
  `docs.aglyn.com`**, which removes the several hundred duplicate pages
  outright rather than asking a crawler to fold them away.
- `/status`, `/assets/`, `/img/` and `/search-index.json` are the exceptions.
  The first is the page being preserved; the rest are what it loads from its
  own origin, and `@easyops-cn/docusaurus-search-local` fetches that index with
  no CORS headers waiting on the far side.

That leaves exactly one duplicated page, `/status` itself, and Docusaurus
already emits an absolute `<link rel="canonical" href="https://docs.aglyn.com/status">`
on it (built from `url` in `docusaurus.config.ts`) to consolidate it. See
`apps/docs/specs/status-host-redirects.spec.ts`.

⛔ Not `X-Robots-Tag: noindex` on the status host. It contradicts the canonical
on the same response — one says drop this URL, the other says fold it into
`docs.aglyn.com/status` — and the risk is that the `noindex` travels with the
canonical and takes the real page out of the index.

**Verify from a browser, not curl** (`aglyn-docs` challenges anonymous clients
with 429): `status.aglyn.com` ends on the status page with cards rendered and
search working, `status.aglyn.com/getting-started` ends on `docs.aglyn.com`,
and `docs.aglyn.com/status` is unchanged.

An account-owner alternative is a Vercel domain-level redirect (Settings →
Domains → redirect `status.aglyn.com` to `docs.aglyn.com`). It is the stronger
signal — no copy at all — at the cost of the vanity URL never staying in the
address bar. Pointing the hostname at a besigner screen on the marketing site
is the one option that is simply wrong: a marketing screen cannot probe
anything live, cannot tell `unknown` from `down`, and would put the status page
on `aglyn-tenant`, the runtime it is supposed to report on.

## The probe

```bash
node tools/scripts/probe-uptime.mjs                        # production defaults
node tools/scripts/probe-uptime.mjs http://localhost:4200  # anything else
```

It probes three kinds of row. A **health** row reads one of the JSON contracts
listed at the top of this file. A **page** row — see
[The front door](#the-front-door) — fetches the URL a visitor types and grades
what a visitor would get. A **render** row — see
[Uncached renders](#uncached-renders) — fetches a page no cache can answer.

Exits non-zero if any target is down. `.github/workflows/uptime-probe.yml`
asks GitHub to run it every 15 minutes on GitHub's runners — not our
infrastructure, which is the only part that makes it a real probe. A monitor
hosted on the thing it monitors cannot observe its own outage.

:::danger GitHub's schedule is not the cadence (AGL-3568)
On 2026-10-05 GitHub ran this workflow four times (00:00, 05:29, 12:29Z) and not
once during the 28 minutes every uncached tenant page hung to Vercel's 60 s
limit. The cadence that alerts is the console's
[render monitor](#uncached-renders), every five minutes on Cloud Scheduler.
This workflow is the second opinion and the manual check.
:::

It refuses to follow redirects. A base URL that `3xx`es to the real host would
otherwise report the redirect target's health under the wrong name, and
pointing a job at a redirecting hostname is a mistake already made once here —
`CONSOLE_BASE_URL` kept pointing at `aglyn.io` after the domain move and every
scheduled cron failed for a week (AGL-786).

It also fails a target whose response is **cacheable**, even if that response
says `ok`. A health check that can be cached has stopped being a health check.

### What this is not

GitHub's scheduled runs are best-effort: they can be delayed, skipped under
load, and stop entirely if the repository goes quiet for 60 days.

**A gap in the history is not evidence of an outage, and an unbroken green
history is not evidence of 100% uptime.** Do not quote it as one. It exists so
the endpoints are exercised continuously from outside the deploy, and so there
is something concrete to point a paid external monitor at when one is chosen.

## The front door {#the-front-door}

**Every monitor on this page asked a health route until 2026-09-09, and a
health route is not the path a visitor takes** (AGL-2709).

On 2026-09-09 every tenant page answered **HTTP 500** with a
`DYNAMIC_SERVER_USAGE` digest for about ten minutes. Both page-shaped monitors —
`Published sites` on `/api/health/render/site` and `Marketing site` on
`/api/health/render/marketing` — reported **100.000%, no downtime recorded**.
Neither was broken. They run the page loader inside a route handler declared
`dynamic = 'force-dynamic'`, and the failure was in the ISR path that assembles
that loader's output into a document at request time. No `/api/*` route enters
it, so no health door on this page could have seen the outage. GCP's log-based
`server-errors` alert named the route in about 90 seconds; the page monitors
never noticed at all.

So the canaries answer a real question and the wrong one. `probe-uptime.mjs`
now also fetches the pages themselves:

| Row | URL | Asserts |
| --- | --- | --- |
| `front-door/site` | `https://demo.aglyn.app/` | a visitor gets a page |
| `front-door/marketing` | `https://aglyn.com/` | the same, through the `cname--` custom-domain path |

A row is green only on **HTTP 200**, `content-type: text/html`, a document that
reaches `</html>`, and asset references under `/_next/static/` proving our app
rendered it. A parked domain, a CDN error page and a half-streamed render are
all valid HTML and all fail. The assertion is deliberately structural: site copy
belongs to whoever owns the site, and `<meta name="generator" content="Aglyn">`
is not on the list either, because it is suppressed on white-labeled sites by
design (AGL-2088).

:::caution A challenge is neither a pass nor an outage
Vercel Bot Protection answers a plain client with a **429 Vercel Security
Checkpoint**, which is exactly why `marketing-home` and `customer-site` were
repointed off real pages in the first place — they read 0% for a week while both
sites were healthy. The probe sends `x-aglyn-probe` (see
`tools/scripts/lib/probe-headers.mjs`), matching the **"CI and uptime probe
bypass"** Vercel rule, so it reaches the app.

When a challenge comes back anyway the row reads **`CHAL`**, not `DOWN`, and
says so in words: bot protection answered instead of the app, check
`AGLYN_PROBE_TOKEN` and the bypass rule. It is still red — a check that cannot
see the site has not verified it — but it points at the firewall rather than at
the app. Reporting a challenge as an outage is the false alarm that got this
coverage traded away once already.

The Slack alert makes the same distinction. A front door that is genuinely down
gets the loudest sentence on the list — *a visitor is NOT getting a page* — and
a CHALLENGED row gets no claim at all, only the verdict the probe actually
produced. The probe has no dedupe by design, so an inaccurate claim here would
repeat every fifteen minutes.

Verified 2026-09-09 against the live hosts, from a client with no token: both
`https://demo.aglyn.app/` and `https://aglyn.com/` answer **429** and the probe
reports `CHAL` on each, exit 1.
:::

**What a green front-door row still cannot rule out.** Next serves a stale ISR
document while a fresh render fails, so a `HIT` can outlive the render that
would produce it — and not only for one `revalidate` window: an entry the
platform cannot replace is served until the deployment changes.

The row now says so. It reads **`x-vercel-cache`** and **`age`**, and a 200 that
came out of the cache prints the disclaimer with it:

```
UP  front-door/site  a visitor gets a page · cache=STALE age=111s — FROM CACHE,
                     so this 200 is not evidence the render works
                     (check-render-errors.mjs is)
```

:::danger It was reading a header Vercel does not send
Until 2026-09-09 the row recorded **`x-nextjs-cache`**, and the Vercel edge
answers in its own header. Measured that day against both front doors with a
bypass token: `demo.aglyn.app/` -> `x-vercel-cache: STALE`, `age: 105`;
`aglyn.com/` -> `x-vercel-cache: HIT`, `age: 50`. Neither carried
`x-nextjs-cache` at all. So the one note on this whole board that acknowledged
the ISR cache was **absent from every production row**. `x-nextjs-cache` is kept
as the fallback because the probe can be pointed at a local `next start`, which
has no edge in front of it.
:::

**And it is still not graded, now with a measurement behind that.** Sampled
twice twenty minutes apart on 2026-09-09, `demo.aglyn.app/` read `STALE` both
times (`age` 105s, then 111s) and `aglyn.com/` read `HIT` then `STALE` (50s,
69s) — with nothing wrong. The route sends `cache-control: public, max-age=0,
must-revalidate` and no `s-maxage`, so the edge revalidates against the ISR
store on essentially every request and `STALE` is its normal resting state. A
check that reddened on `STALE`, or on `age` past some threshold, would fire
every fifteen minutes forever. That is the false alarm that got the two GCP page
checks repointed off real pages in the first place, and it is not worth
repeating for a signal this weak.

**What closes it is the 5xx rate split by route** — see
[Reading the drain](#reading-the-drain).

Every render canary must have a front door of the same name, checked from the
filesystem by `npm run test:front-door` in both directions — a third canary
fails that suite until a real page fetch is pointed at the same runtime, and a
front-door key that names no canary fails it from the other side. A proxy
measurement is only trustworthy while the thing it stands for is also measured,
which is the whole lesson of the outage.

```bash
# Point it at a local production server to watch it go red on real code.
# Only an override may carry a path: the e2e fixture seeds /home and /survey
# and no root screen, so a local run pinned to `/` would report a 404.
node tools/scripts/probe-uptime.mjs \
  'front-door/site=http://localhost:4500/home' --only front-door
```

**The external half fetches real pages.** Read from the live project on
2026-09-14: the GCP checks `marketing-home` and `customer-site` request
`aglyn.com/` and `demo.aglyn.app/` themselves, with the bypass header, and the
render canaries are watched by UptimeRobot (`Marketing site`, `Published
sites`). Keep both arms: `sites` red with `delivery` green is still how a reader
tells our sample workspace from a platform event. The repoint described under
[Repointing `marketing-home` and `customer-site`](#repointing-the-two-page-checks)
was never applied, and should not be now.

## Uncached renders {#uncached-renders}

**What happened.** beta.222 merged 2026-10-05 14:54Z. For about 28 minutes
every uncached page render on the tenant hung to Vercel's 60 s limit (504): the
site layout awaited a theme-font stylesheet with no deadline (AGL-3485, fixed
by AGL-3564). Nothing alerted:

- the GitHub probe was not running (see above);
- the front-door rows fetch `/`, which the ISR cache answered — and a cached
  page is what a visitor to a cached page got, so the row was right and
  useless;
- `/api/health/render/site` reported `ok` throughout: it runs the page LOADER
  in-process and never the `[host]/[scheme]/layout.tsx` the hang was in.

**What closes it (AGL-3568).** Three changes, one per gap.

1. **The render monitor** —
   `apps/console/app/api/admin/render-monitor/route.ts`, driven by
   `consoleRenderMonitor` on Cloud Scheduler every five minutes. It runs on
   the CONSOLE, a different deployment from the one it watches, and fetches
   two pages per watched site over HTTP with the `x-aglyn-probe` bypass:
   `/search` (`force-dynamic`, so rendered per request inside the full layout,
   200 is the pass) and `/aglyn-render-probe-<nonce>` (a path nobody has
   requested, so the catch-all renders it in the ISR context every published
   page renders in; the site's own 404 document is the pass). A cache state of
   `HIT`/`STALE` fails, because it proves no render. Each fetch gives up at
   25 s. Two failing runs in a row raise `system.siteRenderFailing` (must,
   immediate, red) through `raiseOperatorAlert`, which also posts the
   Slack-compatible `OPERATOR_ALERT_WEBHOOK_URL`; the first pass after raises
   `system.siteRenderRecovered`.

   **A challenge is blind, not down (AGL-3580).** A run whose only failures
   are Vercel checkpoint 429s saw nothing of the site. It leaves the site's
   status and failure count as they were, and two such runs in a row raise
   `system.renderMonitorBlind` once instead. On 2026-10-05 the console had
   no `AGLYN_PROBE_TOKEN` (set 22:57Z), every probe was challenged from
   18:35Z, and the monitor reported "Pages are not rendering on aglyn.com"
   then "rendering again after 3 h" for a site that was serving pages
   throughout. It cleared at 21:35Z only because beta.224's console also sends
   `x-vercel-protection-bypass`, which skips bot protection as well as
   Deployment Protection. State lives in
   `operatorHealthState/render-monitor--<host>`, beside every other health
   check. Watched by default: `demo.<NEXT_PUBLIC_TENANT_DOMAIN>`; add
   `aglyn.com` and any other site with `RENDER_MONITOR_ORIGINS` on the
   console. Logic and spec: `libs/tenant/data/admin/src/lib/server/render-monitor.ts`.
   The monitor itself is a row on `/api/health/crons` (`render-monitor`,
   30-minute grace), so a monitor that stops is red too.

   **Real pages (AGL-3571).** Both probes above draw the layout and no page
   body, and beta.223 (2026-10-05, AGL-3565) hung only page bodies with an
   image: `demo` has none. So a third probe, `page`, draws one real page per
   site per run (rotating through its list), fresh, through the tenant's
   production `*.vercel.app` domain with `?tenantHost=` set to a spelling of
   the site no cache holds (the `[host]` segment is in the ISR key and
   `normalizeHostAlias` resolves every case/trailing-dot spelling to one
   site), with the Deployment Protection bypass (`AGLYN_VERCEL_BYPASS`, else
   Vercel's exposed `VERCEL_AUTOMATION_BYPASS_SECRET`). On Aglyn's console
   `RENDER_MONITOR_PAGES` names one client site's home page and another's
   `/`, `/services`, `/contact` — the production canary's pages
   (RELEASING.md, "The production canary") — and it watches those two sites
   (Aglyn's own `aglyn.com` pages when the variable is unset); elsewhere
   `RENDER_MONITOR_PAGES` + `RENDER_MONITOR_RENDER_ORIGIN`.
2. **The render canaries run the document** — `/api/health/render/site` and
   `/api/health/render/marketing` now carry a `document` check beside
   `render`: they call the real site layout (an async Server Component is a
   function, so calling it runs every await it makes) and the catch-all page's
   `generateMetadata`, inside a 10 s real-timer budget. A hang reads
   `layout-timeout`; a throw `layout-threw`/`head-threw`. The uptime probe's
   tenant rows already read both routes.
3. **The GitHub probe renders too** — every front door gets
   `render/<door>/dynamic` and `render/<door>/isr` rows with the same two
   paths, graded by `gradeUncachedRender` in `tools/scripts/lib/front-door.mjs`.
   Unlike a front-door row, a cached copy FAILS here.

Measured 2026-10-05 against production from a browser: `demo.aglyn.app/search`
and `aglyn.com/search` answer 200 `x-vercel-cache: MISS`; a fresh
`/aglyn-render-probe-*` path answers 404 `MISS` with a complete document; `/`
on `demo.aglyn.app` answered `STALE` in the same minute.

```bash
# Just the render rows, against production (needs AGLYN_PROBE_TOKEN):
node tools/scripts/probe-uptime.mjs --only render/
# What the console monitor sees right now, without recording anything:
curl -s -H "x-cron-secret: $CRON_SECRET" https://app.aglyn.com/api/admin/render-monitor
```

### Aglyn AI failing (AGL-3683)

Staff hear about Aglyn AI breaking from three operator alerts, all from the AI plugin:

- `ai.providerUnavailable`: the provider refused the platform key or the account ran out of credit.
- `ai.jobFailed`: a job failed on our side. That covers provider errors, a step that produced nothing, a build that delivered nothing, and a guided start that broke a building rule.
- `ai.buildPartlyFailed`: a build finished `done` with some parts failed on our side.

None of the three fires when the model declines a brief or when the site has AI switched off. Each is deduped per job kind for an hour, and the repeats are counted into the next alert.

Like every operator alert, they go to the Staff console bell, the operator email and `OPERATOR_ALERT_WEBHOOK_URL`. Every operator alert that fires is also written to the `operator-alerts` log (`writeOperatorAlertLog`, through the error beacon's credential, because Vercel stdout never reaches GCP). The policy `Aglyn AI failing (AGL-3683)` (`alertPolicies/9373378137392338654`) pages on the AI ones. It copies its channels from `Server errors: uncaught 5xx (AGL-1921)`, which today means the email channel plus Slack `#alerts (outages)`. Rerun `node tools/scripts/setup-ai-failure-alert-policy.mjs` whenever that routing changes.

**When it fires:**

1. Open the alert in the Staff console. It names the job, the workspace, the step and the runner's own error.
2. Search the logs for `ai job failed` (or `ai build stopped`) to tell one job from every job of that kind.
3. If the provider is the cause, check `ai.providerUnavailable` and the provider's status page.

## Production monitoring and alerting (AGL-1502, 2026-08-13)

The external monitor AGL-1148 called for. Lives in **GCP Cloud Monitoring on
`aglyn-main`** — already paid for (free tier: 1M uptime-check executions/month;
current usage ≈ 216k), alerting built in, and not hosted on anything it
monitors. **Every alert emails** notification channel `7043898327231541746`;
eight of the 22 policies also post to Slack `#alerts (outages)`
(`12534132313907800068`).

Console: https://console.cloud.google.com/monitoring/uptime?project=aglyn-main

### What is watched

| Check | Target | Asserts | Interval |
| --- | --- | --- | --- |
| `console-health` | `app.aglyn.com/api/health` | HTTP 2xx **and** `$.status == "ok"` | 15 min |
| `console-imaging` | `app.aglyn.com/api/health` | `$.imaging.ok == true` | 5 min |
| `tenant-health` | `aglyn.com/api/health` | HTTP 2xx **and** `$.status == "ok"` | 5 min |
| `marketing-home` | `aglyn.com/` | 2xx and body contains `Aglyn` | 5 min |
| `customer-site` | `demo.aglyn.app/` | 2xx and body contains `Aglyn Demo` | 5 min |
| `auth-doors` | `app.aglyn.com/api/health/auth-doors` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `journeys` | `app.aglyn.com/api/health/journeys` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `backup-state` | `app.aglyn.com/api/health/backups` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `signup-volume` | `app.aglyn.com/api/health/signup-volume` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `rate-limits` | `app.aglyn.com/api/health/rate-limits` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `server-errors` | `app.aglyn.com/api/health/server-errors` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `billing-webhook` | `app.aglyn.com/api/health/billing` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `beacon-heartbeat console` | `app.aglyn.com/api/health/error-beacon` | HTTP 2xx and `$.status == "ok"` | 15 min |
| `beacon-heartbeat tenant` | `aglyn.com/api/health/error-beacon` | HTTP 2xx and `$.status == "ok"` | 5 min |
| `scheduled-jobs` | `app.aglyn.com/api/health/crons` | HTTP 2xx and `$.status == "ok"` | 15 min |
| Cloud Functions | `execution_count{status != ok}`, every function except `beforeSignupCreate` | > 2 failures in 5 min | metric |
| `beforeSignupCreate` | `blocking_fn_post_errors`: POST with HTTP status ≥ 500 | any | log-based metric |
| Cloud Scheduler | job attempt logged at `severity >= ERROR`, every job except the three high-frequency beats | any | log match |
| Cloud Scheduler, per-minute beats | `scheduler_beat_attempt_errors` for `pluginJobsBeat` and `consoleAiJobsBeat` | > 2 failed attempts in 10 min, per job | log-based metric |
| Cloud Scheduler, `consoleFastCrons` (every 15 min) | `scheduler_beat_attempt_errors` for `consoleFastCrons` | > 1 failed tick in 30 min | log-based metric |
| Firestore rules denials | `rules/evaluation_count{result = DENY}` | > 5,000 in a trailing hour | metric |
| Aglyn AI failing | `operator-alerts` log, `jsonPayload.type=~"^ai\."`, production | any (alerts are deduped per job kind per hour before they are written) | log match |

The two Cloud Scheduler rows were one until 2026-09-20. `pluginJobsBeat` and
`consoleAiJobsBeat` fire every minute, so a single network-level miss at their
Cloud Run URL (a 502, a 500, one DNS failure) is followed sixty seconds later
by a success, and between 2026-09-13 and 2026-09-20 every page the per-entry
policy sent was exactly that: three isolated misses on `pluginJobsBeat`, none
on any hourly or daily job. The per-entry policy (`4528373087515223949`) now
excludes those two job ids, because on every other job one failed attempt is
the whole day's run; the beats are counted by the log-based metric
`scheduler_beat_attempt_errors` and policy `5497524193796313076` pages at three
failed attempts inside ten minutes for one job, which is a beat that has
actually stopped. The threshold was set by an agent asked to fix the alerts, not
chosen by the account owner; move it if three minutes of a dead beat is too
long to wait.

`beforeSignupCreate` left the `execution_count` condition on 2026-10-14. It
is an Identity Platform blocking function, so its URL is public and
internet scanners fetch it with GET within seconds of each deploy. Those
GETs get 400 or 404, and they count as failed executions: four of them
after the 19:28Z deploy that day paged "Cloud Function executions
failing" while every real sign-up returned 200. In the thirty days before
that, every non-200 on the function was a scanner GET. Identity Platform
always calls it with POST, and a refusal by design (a rate limit or a fraud
rule) is a 400. So the policy (`14477715269922902903`) counts it
through the log-based metric `blocking_fn_post_errors` instead: any POST
that ends in a 5xx, which is a sign-up the function failed to decide.

`consoleFastCrons` joined the beats on 2026-09-30 (AGL-3423). It runs every
fifteen minutes with `retryCount: 0` and both of its routes are idempotent
claim-and-work sweeps, so the next tick does whatever a missed one would have;
its two failures on record (2026-09-08 a 500, 2026-09-29 a 503) were Cloud Run
front-end refusals with no request in the container's log, each followed by a
clean tick. The policy (renamed `High-frequency beat job failing repeatedly`)
gives it its own condition, **two failed ticks inside thirty minutes**, because
the per-minute rule of three in ten can never trip on a fifteen-minute job.
`/api/health/crons` still reds it at 45 minutes of silence either way.

:::caution This table was re-read from the live project on 2026-09-14
Fifteen checks, every one from three regions, every one green for the 24 hours
before that read. `scheduled-jobs` exists (policy `9360426648422354663`), and
`marketing-home` / `customer-site` fetch real pages. The sections further down
about checks sitting at 0% and a missing `scheduled-jobs` check are history.

**Detection budget (AGL-2947): an outage must reach a person within ten
minutes.** Every uptime policy fires after 60 s of failure in 2 of the 3
regions, and every health door reuses its verdict for at most two minutes
(`HEALTH_PROBE_TTL_MS`). The 15-minute rows are not the fast path: each of
those doors also has a 5-minute UptimeRobot monitor, whose worst case is
2 min memo + 5 min period + UptimeRobot's own confirmation delay. That delay
has not been measured on this account; the budget holds for any delay up to
three minutes. The doors with no
UptimeRobot monitor (`console-imaging`, `beacon-heartbeat tenant`) run every
5 minutes here for that reason.

A table of what is *meant* to be watched is not a list of what *is*; verify it
with [the read-only commands below](#verifying-the-monitor-yourself) before
quoting it.
:::

Notes that keep these honest:

- **`Firestore rules denials` is a cost alarm, not an outage one** (policy
  `376530170935955049`, AGL-2949, email only, severity WARNING). Refused
  listens bill the reads their rules perform, and the Firebase usage graph does
  not show those reads. From Aug 20 to Sep 4 a dead-session listener loop ran
  400K–1.7M denials a day, about $2 of reads that only the invoice ever
  reported (AGL-2944). Normal is under 200 an hour; the loop peaked at 89K.
  Replayed before it was created: over 5,000 in 12 hours of Aug 20 and 15
  hours of Sep 3, never in the week after.
  ⚠️ The metric is published under **two** monitored resource types with
  identical values (`firestore.googleapis.com/Database` and
  `firestore_instance`). The condition filters to the first. Query it the same
  way, or a sum across both can double.
  The threshold is absolute, and fine while legitimate denials are rare: after
  AGL-2945 a stuck listener costs at most 12 an hour past its first, so 5,000
  an hour is hundreds stuck at once. When legitimate denials grow with users,
  move it to a ratio against `result = ALLOW`.
- `rate-limiter`'s check and policy were created 2026-08-17 (`rate-limits
  health check failing (AGL-1717)`), closing the gap this note used to
  describe. The forced-failure lever still exists and is still the way to
  re-prove the path end to end: `RATE_LIMIT_ALARM_MAX_CALLS=-1` in the
  console's Vercel env → every probe reports degraded → expect the email →
  unset.
- `console-imaging` exists because `imaging.ok` is **deliberately body-only** —
  variant encoding being down is degraded, not an outage, so it must not 503
  the main check. A status-code monitor is blind to it; this check reads the
  body with a JSONPath matcher. That failure mode was real: three weeks of no
  WebP variants, discovered by archaeology (AGL-1468).
- `backup-state` closes AGL-1490's alert gap: 503 when the **newest** backup is
  unusable, none is READY, or the newest READY is older than 8 days. The
  probe's verdict logic is `backupsHealth` in `health-report.ts`, spec-covered.
  **"Newest" is load-bearing, and it was learned the hard way.** The rule was
  originally "any non-READY backup fails", and that made the check incapable of
  ever reporting green: managed Firestore backups flip `READY` →
  `NOT_AVAILABLE` at ~7 days while their `expireTime` sits ~90 days out, so a
  working weekly schedule always shows a pile of aged-out backups beside
  exactly one READY one. It went red on 2026-08-13 and stayed red for four and
  a half days — 210 consecutive windows, 6/6 probe regions — while the backups
  were entirely healthy (AGL-1843). An aged-out backup behind a good one is how
  a managed backup *ends*, not a failure; what reproduces AGL-1490 is a newest
  run that produced nothing usable, so that is what is measured.

  **Second pass (2026-08-24, AGL-1843): the check now has THREE states, not
  two.** Everything it could not establish — a transient upstream error, a
  partial listing (`ListBackupsResponse.unreachable`), a run that had not
  finished — used to collapse into `backup-failed`, the loudest thing it can
  say, and in every one of those cases it was false. Indeterminate now answers
  **200** with `determinate: false` and its own code (`backups-unreadable`,
  `backups-partial`, `backups-not-ready-yet`). Three things bound that so it
  is not fail-open: it is only tolerated while a backup younger than 8 days
  exists, it never overrides a stale READY backup, and PERMANENT upstream
  refusals (missing credential, 401/403/404) stay hard red so a revoked
  `roles/datastore.backupsViewer` cannot silently retire the check. The same
  pass also stopped reading `NOT_AVAILABLE` as damage at all: it is documented
  as "not available **at this moment**", and the same backup ids were measured
  flipping in BOTH directions (`3b5238df` and `eb4d21e3` were both
  `NOT_AVAILABLE` on 2026-08-17 and both `READY` on 2026-08-24). What goes red
  is the fact that actually matters — no restore point inside the age budget.
  Since AGL-1843 the same endpoint carries a SECOND, separately-labeled check —
  `exports` — watching the daily Firestore GCS export
  (`gs://aglyn-main-firestore-exports`, `consoleFirestoreExport`): 503
  when no completed export exists or the newest is older than 2 days
  (`exportsHealth`, also spec-covered). Separate checks on purpose: the body
  says WHICH recovery layer is degraded — `checks.backups` is Google's
  managed backups, `checks.exports` is our own portable copy — instead of
  blending two very different failures into one verdict.
- `signup-volume` is the AGL-1536 wave alarm — the detection layer over the
  AGL-1534 rate limit. The endpoint 503s when more than 10 orgs were created
  in the trailing hour (one maxed-out IP under the AGL-1534 cap can produce
  exactly 10, so 11+ means multiple addresses — the shape the limiter cannot
  see; baseline today is ~0/h against 4 orgs total). **When it fires:** open
  the console org list and look at what arrived; a launch-day rush of real
  people is good news, a wall of gibberish names is a wave — pull the
  `signups` feature lock from the staff console (runbook:
  `apps/docs/docs/staff-console/lockdown.md`), which refuses sessions to
  accounts created after the lock while every existing account signs in
  untouched. A pure log-based metric was the lighter design, but Vercel Hobby
  stdout never reaches GCP Logging (see the honest-gaps list), so the count
  is read from the `orgs` collection itself — which also means a creation
  path that skips any log line still moves the alarm.
- `rate-limiter` is the AGL-1693 listener for AGL-1679's degradation markers.
  `consumeRateLimit` fails **soft** — a Firestore blip drops every durable
  limiter (sign-in, passkeys, password reset, email verification, org create,
  form submit, page-protection unlock, the public REST API's per-key quota) to
  a per-instance cap. AGL-1679 made that findable by writing one marker on
  recovery; nothing read it, so a degraded window would still have passed
  unnoticed in real time. The endpoint 503s when any fallback happened in the
  **trailing 30 minutes**. **When it fires:** the limiters were wider than
  advertised for a window, in the direction of allowing MORE — check Firestore
  health and GCP status first, then `docs/RATE_LIMITING.md` for what the
  fallback still enforced. Form submissions accepted during the window carry
  `rateDegraded: true` on the stored row (AGL-1667), which is how a billing
  spike gets correlated rather than guessed at.
- **The 30-minute window is the design, not a default.** Markers carry a
  30-day `expiresAt`, so a check that asked "does a marker exist" would sit red
  for a month after a thirty-second blip, and a permanently red check gets
  muted. `backup-state` is the nearer case, not the opposite one: it stays red
  while a *condition* persists — no usable restore point
  (`DISASTER_RECOVERY.md` gap 2) — where a degraded limiter window is an
  *event* that is already over. But it holds that licence only for a condition
  that can actually be cleared. Reading "red until the bad backup is gone"
  literally is what produced AGL-1843, because an aged-out `NOT_AVAILABLE`
  backup never goes away inside its 90-day retention: the condition was
  unclearable, so the check was permanently red, and the mute this very
  paragraph warns about is exactly what it was earning. **Before giving any
  check a persistent-condition licence, name the event that clears it.** The
  window's floor is set by this
  alert path, not by taste: 2 min probe memo + a 15 min GCP check period + 1 min
  sustained failure before the email means anything under ~18 minutes can go
  red and green again before that policy tells anyone.
- `billing-webhook` is the AGL-1924 standing alarm over the one subsystem
  where silent failure costs money directly. **Stripe supplies the
  denominator, and it has to.** `stripeEvents` alone cannot answer this: the
  webhook returns 400 *before* claiming the idempotency document, so a
  rejected delivery writes nothing and an empty collection reads identically
  whether nothing happened or everything was refused. That is exactly how the
  2026-08-14 checklist tick came out green while AGL-1551 had the live
  endpoint 400ing 100% of deliveries behind an "Active" badge. The endpoint
  503s when Stripe holds no endpoint at
  `https://app.aglyn.com/api/billing/webhook` (`endpoint-missing` — nothing is
  even being attempted), when Stripe has disabled it (`endpoint-disabled`),
  when Stripe attempted and **failed** deliveries in the trailing hour
  (`deliveries-failing` — the AGL-1551 / AGL-1560 shape), when a REQUIRED
  event type has fallen off the destination (`events-unsubscribed` — the
  AGL-1798 shape, and the quietest of them: Stripe simply stops sending that
  one, so there is no failed delivery to count and every other number reads a
  perfectly healthy zero), when a delivery **landed, answered 200 and moved
  nothing** (`handlers-inert`, AGL-1954), when a delivery **only landed on a
  retry** (`deliveries-retried`, AGL-2039), when the separate **Connect**
  destination is absent, disabled or has lost `account.updated`
  (`connect-endpoint-missing` / `connect-endpoint-disabled` /
  `connect-events-unsubscribed`, AGL-2122 — a second destination sharing the
  same URL, told apart only by its `aglyn_scope=connect` metadata stamp,
  without which `syncConnectAccountStatus` never runs and a restricted
  merchant keeps selling on a stale `stripeChargesEnabled`), or when the
  census could not be taken at all (`stripe-unavailable`; unknown is never a
  pass).
  `deliveries-retried` is the arm that reconciles this check with the Stripe
  Dashboard. `delivery_success=false` is a **terminal-state** filter over
  EVENTS: an event that 400s three times and then succeeds on the fourth reads
  back clean, so it is zero in `undelivered`, present in `processed` and zero
  in `inert` — every number here describes a healthy hour while three real
  attempts failed. The Dashboard's denominator is delivery **attempts**, which
  is why AGL-1906 reported 0.00% over the same window the Dashboard showed 30%
  for and both figures were correct; the three attempts it could not see were
  AGL-1551's. The webhook now decides lateness at claim time — the distance
  from `event.created` to the claim written by the attempt that actually got
  through — and stamps `retriedAtMs` past 120 seconds, calibrated against a
  measured healthy band of 1.0–3.7s and the AGL-1551 event's 16,665s. Deciding
  it at write time is what keeps the probe a `.count()` aggregation rather
  than a document scan on a public endpoint. An absent, zero or non-numeric
  `created` stamps **nothing**: `strictNullChecks` is off repo-wide, so
  folding it to zero would read as a 56-year lag and red this check
  permanently on its own missing input.
  `handlers-inert` is the one that closes the last blind spot in this check:
  Stripe scores the status code, so a handler that drops the work silently
  keeps `delivery_success` true and `undelivered` at zero. The webhook now
  reports what it **committed** rather than that it ran — a write observed
  from inside the call that commits it, never a note beside one — and stamps
  `inert: true` on the event's own `stripeEvents` claim when a required event
  produced neither a committed effect nor a **named** deliberate skip. The
  naming is what keeps this off the ordinary traffic that correctly does
  nothing (a tenant shopper's subscription, a marketplace refund, a `won`
  dispute nobody claimed); conflating those with a silent drop would be alert
  fatigue, which is its own failure. **Residual gap:**
  `checkout.session.completed` is owned entirely by the plugins and is
  recorded as a deliberate skip — closing that half needs the plugin handlers
  to report `claimed` (the AGL-2429 mechanism exists but is wired only for
  `charge.dispute.*`).
  **It cannot page for lack of business:** the verdict never keys on the
  absence of events, so a quiet night scores zero failed deliveries and reads
  healthy for the right reason. Events emitted and events processed are
  carried in the body for whoever reads the incident and are deliberately not
  verdict inputs — no defensible floor exists for them until the beta produces
  a baseline. **Clearing event:** a trailing-hour window with an enabled
  endpoint and no failed deliveries; everything is a sliding window over live
  Stripe state, so nothing latches. `npm run audit:stripe-webhook` (AGL-1906)
  is the deeper point-in-time join to run once this fires, and it owns the
  subscribed-event-list assertion this check deliberately does not duplicate.
- `beacon-heartbeat` (console and tenant) is the AGL-1923 dead-man's switch,
  and it is the only condition in the project that watches for **silence**.
  Every other log-match policy here can report only the *presence* of an
  entry: the `Client error beacon` policy fires when a browser error appears,
  so if the beacon stops writing, that policy goes quiet — and quiet is the
  reading it also gives on a healthy day. That policy's filter excludes
  `localhost` and `127.0.0.1` in `jsonPayload.context.httpRequest.url`,
  because `/api/errors` on a developer's machine writes to the same production
  log through the same credential, and those reports outnumbered the deployed
  ones 219 to 17 over a week — 87 of the last 100 alert-violation events in
  the project. The exclusion is on the URL rather than on the absence of
  `serviceContext.version`, which separates the two just as cleanly today but
  fails the wrong way: a deployment that stopped stamping a commit ref would
  go silently unwatched, whereas a dev report with no URL merely stays noisy.
  That exclusion is now defence in depth rather than the fix — since AGL-1925
  the beacon refuses to write at all off a deployed runtime. **A dead beacon is
  indistinguishable from zero errors**, and all three failure paths in
  `reportClientErrors` end in a `console.warn` to a log that retains an hour
  and drains nowhere. The endpoint writes one INFO entry to the separate
  `client-error-beacon-heartbeat` log through the beacon's own credential and
  transport, and 503s when that write does not land: `no-credential`
  (the deployment's `FIREBASE_*` admin credential is missing or unparsable),
  `http-401`/`http-403` (the service account lost `logging.logEntries.create`),
  `http-429` (Logging quota), `credential-unavailable` (the credential is
  configured and did not mint a token on this attempt), `transport-TimeoutError`
  (Logging unreachable within 4s). **Two deployments, two checks,
  deliberately** — `/api/errors` exists in both the console and the tenant
  runtime with different admin credentials, so a console heartbeat proves
  nothing about the tenant one.
  **Clearing event:** the next heartbeat write that reaches Cloud Logging;
  nothing latches, so recovery shows within one probe TTL (5 min) plus one
  check period (15 min). The heartbeat log id is *not* `client-errors` on
  purpose — writing there at `severity >= ERROR` would trip the existing
  policy on every probe, building the alert fatigue this exists to prevent.
- **⚑ ONE MISS IS TOLERATED, TWO ARE NOT (AGL-2713).** The console's beacon
  door answered `503 no-credential` twice on 2026-09-09 — 15:12 and 17:22 UTC,
  each minutes after new capacity from the 15:08 deploy of v1.0.0-beta.103,
  each self-clearing (`status: ok` in 140 ms minutes later). The tenant door,
  which has its own credential, stayed up throughout, and the beacon code path
  had changed by one comment line since the previous release. Between them the
  two blips took the 15-minute `Uptime probe` workflow red (17/18 up) and
  opened four GCP alert events; UptimeRobot's 5-minute poll saw neither and
  still reads 100.000%. A monitor that cries wolf is worse than the gap it
  covers, so the door now grades a heartbeat rather than a sample:
    - **A refusal still reds on the first sample.** `http-401`, `http-403`,
      `http-429` and `no-credential` are permanent until a person acts, so
      they are never retried and never forgiven. They page exactly as fast as
      they did before.
    - **An undecided attempt is retried once**, 250 ms later.
      `credential-unavailable` (new: the admin app and certificate are both
      present and `getAccessToken()` produced nothing — a JWT-bearer exchange
      that on a cold lambda is the instance's first outbound TLS) and
      `transport-*` are the only two codes that mean nothing was established.
    - **A second miss is forgiven only against proof**, and the proof is a
      durable marker — `rateLimits/beaconHeartbeat_{service}`, field
      `heartbeatAtMs`, written by every successful probe and swept by the
      collection's existing `expiresAt` TTL policy. Inside a 15-minute grace
      the door answers 200 with `code: heartbeat-missed` and carries
      `attempts` and `minutesSinceHeartbeat` so the tolerance is visible on
      the staff board. Outside it, or with no marker, or with a marker that
      cannot be read, it reds.
    - **Nothing here can produce a door that never reds.** The marker records
      landings only, so a deployment whose credential has never worked has
      nothing to forgive with; an unreadable store fails closed; a landing
      timestamped in the future is refused. Worst case a sustained failure
      reds about 20 minutes later than it used to — one grace window plus one
      probe TTL — and the 15-minute workflow sees it on its next run.
    Both apps run the same `beaconHeartbeatProbe`; the routes differ only in
    which credential and service name they carry.
- **Hydration mismatches are split off into a RATE policy (AGL-2523).** React
  #418/#423/#425 are reported by `onRecoverableError` — the visitor has a
  working page, React re-rendered — and a page translator or an in-app-browser
  webview produces exactly what a genuine server/client divergence produces.
  Measured 2026-09-01: eight #418s inside a nine-minute window, one build,
  three different pages, and those pages loaded with a clean console the next
  day. One visitor. So the beacon labels them `kind: "hydration"`, the
  per-entry `Client error beacon` policy excludes that kind, and
  `Client hydration mismatches spiking (AGL-2523)` watches the log-based metric
  `client_hydration_errors` for **more than 15 in 30 minutes**. Nothing is
  dropped — the entries are written at full severity and still group in Error
  Reporting — and the threshold sits above one visitor because the beacon caps
  a pageview at 10 events and dedupes identical ones. ⚑ `kind` reaches the
  payload as a TOP-LEVEL field for exactly this reason; before AGL-2523 it was
  folded into `message` on the stackless path only, so every stacked error
  arrived unclassifiable and the policy could express nothing narrower than
  "any entry at all".
  ⚑ **A mismatch on a page a translator rewrote never arrives (AGL-3738).**
  React reports a mismatch only after its recovery render has reset `<html>`
  and replaced every translated node, so a translator's marks are gone by the
  time the report is built; the six es-US #418s of 2026-10-12 arrived with
  none. The beacon now watches for the marks from install
  (`watchPageTranslation`: Chrome's `translated-*` class and `<font>`
  wrappers, Microsoft's `_msttexthash`, a rewritten `<html lang>`) and drops a
  hydration report from a page that carried one. An UNMARKED mismatch is still
  reported, and is the one to read.
- **Every beacon entry names a coarse browser family (AGL-3732).**
  `jsonPayload.browser` is exactly one of `safari | chrome | firefox | edge |
  samsung | webview | other`, classified in the browser by
  `libs/aglyn/src/lib/app-utils/browser-family.ts` (an Android `; wv)` or an
  iOS WKWebView/in-app browser is `webview`). The user-agent string and the
  version never leave the page, and the ingest route drops any value outside
  the seven. Added to read the en-GB #418 reports on aglyn.com that carried no
  translator mark: filter `client-errors` on `jsonPayload.kind="hydration"`
  and group by `jsonPayload.browser`. `client_hydration_errors` has no
  `browser` label yet; adding one is a metric edit in Cloud Logging, not code.
- **A stack with no frame of ours never arrives.** `isInjectedThirdPartyFrame`
  drops an error whose every frame is the DOCUMENT rather than a script we
  served — the signature of code a webview or extension evaluated inline. Found
  on `sendDataToNative`, the Meta in-app browser's native bridge, reported as an
  error of ours from aglyn.com/pricing. The comparison is against the document
  and never against `/_next/static/`: an asset-path rule would delete every
  error from a self-hosted deployment serving assets off a CDN. The honest cost
  is that a throw from one of our own inline bootstrap scripts looks identical
  and goes with it. The same rule counts a frame under a foreign scheme
  (`iabjs:`, `chrome-extension:`, AGL-2786) and, since AGL-3423, a frame in a
  script with NO URL — `<anonymous>:line:col`, V8's `eval at …` origin, and
  Firefox's `debugger eval code` — which is what an automation driver's
  `evaluate` and a devtools snippet produce. It is `every`, never `some`: one
  frame of ours, including a URL of ours inside an `eval at` origin, keeps the
  report, and a stack with no frame the rule can read is kept too. It applies
  to unhandled rejections as well as to uncaught errors.
- **A copy of the page that is not on the web never reports (AGL-3759).**
  The beacon sends nothing from a document whose `location.protocol` is not
  `http:` or `https:` (`isWebDocument`): `about:blank` and `about:srcdoc` (a
  translator extension or a framing site rendering our markup into a fresh
  document), a saved page on `file:`, an extension's own scheme. Next.js's
  app router throws `Failed to construct 'URL': Invalid URL` in such a
  document, because it resolves its canonical URL against a location that is
  not a URL; one such report from a tenant site opened the `Client error
  beacon` incident of 2026-10-12. No visitor on the real page sees it, and no
  code of ours can prevent it.
- **The `ResizeObserver` loop notice never arrives (AGL-3423).** `ResizeObserver
  loop completed with undelivered notifications` (older wording: `…loop limit
  exceeded`) is the browser deferring resize callbacks to the next frame. It
  carries no error and no stack, and the beacon drops it on its exact wording.
- **A fault we RECOVER from is labeled, not dropped (AGL-3423).** Each could
  be ours, so all are written at full severity under their own top-level
  `jsonPayload.kind`, excluded from the per-entry `Client error beacon`
  policy, and watched by rate — the same split `hydration` has: the
  log-based metric `client_recovered_errors` (labelled by `kind`) backs
  `Client recovered errors spiking (auth-desync / chunk-load / recaptcha-timeout / firestore-queue, AGL-3423)`,
  which pages at **more than 10 of one kind in 30 minutes**. One storage event
  raises about three `auth-desync` reports and the beacon caps a pageview at
  10, so one visitor cannot reach it. Between 2026-09-21 and 09-30 the
  per-entry policy paged on fifteen `auth/tenant-id-mismatch` reports, every
  one recovered by design.
    - `kind: "auth-desync"` — Firebase's `auth/tenant-id-mismatch`, raised in a
      tab when a sibling tab signs in to a different account pool. The console
      re-checks that tab's session at once and adopts the shared cookie's
      account (AGL-3592), reloads it once it is hidden (AGL-3280), and
      deliberately leaves the rejection unhandled so it is still seen. One storage event raises several
      of them.
    - `kind: "chunk-load"` — a `ChunkLoadError` or failed dynamic import: a tab
      open across a deploy asking for a chunk the origin no longer serves.
      Every boundary, including the two a published page's body actually
      reaches (`PageBodyBoundary` and `[host]/[scheme]/error.tsx`) and both
      apps' `global-error.tsx`, reloads once per tab per half hour and does not
      report what it reloaded (AGL-3279). An `import()` no boundary saw arrives
      as an unhandled rejection; the beacon spends the same recovery on it but
      reloads only once the tab is hidden, because that page is still up and
      may hold unsaved work (AGL-3423). What arrives is the failure the reload
      did not cure, and a burst of them is a broken deploy.
    - `kind: "recaptcha-timeout"` — `reCAPTCHA Timeout`, rejected by Google's
      reCAPTCHA script itself when the App Check provider's iframe does not
      answer in time: a tab throttled in the background, a slow or blocked
      `gstatic.com` (AGL-4068). No code of ours awaits that promise, so it
      arrives as an unhandled rejection whose whole stack is Google's script,
      and App Check retries on the next token request. The beacon labels it
      only when every frame is a reCAPTCHA script, so our own code throwing
      the same words still pages as itself. Two of these paged on 2026-10-25.
      A burst means App Check is failing for everyone.
    - `kind: "firestore-queue"` — the Firestore SDK's write queue died on an
      IndexedDB transaction (`b815`, or the `in-progress transaction` rejection
      beside it). The tab moves itself onto the memory cache and reloads
      (AGL-4156), so one visitor's event is recovered; a burst means the
      durable cache is failing broadly.
- `scheduled-jobs` is the AGL-1955 half of the dead-man's switch, and it is
  the second condition here that watches for **silence**. The `Cloud
  Scheduler` row below it can only report the *presence* of a failed attempt:
  a job that is deleted, paused, or whose `- cron:` line was edited away
  produces no attempt, so it trips neither that policy nor
  `scheduled-crons.yml`'s non-200 check, and quiet reads exactly like healthy.
  **What is downstream of these jobs is metered billing, GDPR erasures, the
  audit archive and scheduled publishing** — a silently unscheduled job means
  customers are not billed, or data is not reaped, with every other row on
  this page green.
  Each job stamps `platformCronBeats/{jobId}` when it is invoked, and merges
  the same time into `platformCronBeats/summary`. The endpoint reads the
  summary (two reads per probe with the watch window, not one per job) and
  confirms any job the summary calls late against that job's own document
  before reporting it, so a stale summary costs a read and never a false red.
  It compares each mark against that job's own cron expression and 503s naming
  the ones that should have run and did not (`job-silent`), never ran at all
  since we started watching (`job-never-reported`), or whose marks it could
  not read (`beats-unavailable`). The inventory and verdict logic are
  `SCHEDULED_JOBS` / `cronJobsHealth` in `health-report.ts`, spec-covered
  branch by branch, and `scheduled-crons-wiring.spec.ts` fails the build when
  a schedule is deleted from the workflow without its inventory row.
  **Nothing on a schedule winds it** — the reader is the uptime probe and the
  staff Health page, so there is no cron here that could itself stop
  unnoticed, which is the AGL-1923 argument for a graded switch over a
  `conditionAbsent` policy.
  **It cannot page for a quiet week:** the mark is stamped by the INVOCATION,
  not by the work, and the expected time comes from the job's cron rather than
  a fixed interval — so `usage-email`, which runs hourly on the 1st and 2nd
  and not at all afterwards, reads green for the twenty-nine days it is
  deliberately idle. **Grace is a property of the RUNNER, and it is a floor
  rather than the exact bar** — the verdict compares the mark against the last
  fire already that old, so the phase of the clock against the schedule
  decides where the threshold lands. GitHub Actions rows carry 24h (weekly)
  because GitHub delays scheduled workflows routinely and a row that reds on
  ordinary lateness is one people mute. No daily job stays on GitHub: the
  last one, `site-care-reconcile`, carried 12h (AGL-4030) until GitHub was
  firing it 7–11h late every day and dropped 2026-11-30 outright; it moved
  to Cloud Scheduler with the daily 90 minutes on 2026-12-01. The two Cloud Scheduler
  rows added by AGL-1617 carry **45 minutes on a 15-minute schedule — red
  between 45 and 60 minutes of silence, three missed fires** — because Cloud
  Scheduler does not drift. That tightening is the point of the move: the 90
  minutes they used to carry was GitHub's drift budget, bought with six
  missed sends of a feature `/product/marketing` sells.
  **Clearing event:** the next invocation of that job; nothing latches.
  **Nothing is outside the inventory any more (AGL-4308).** The daily CRM
  digest and the weekly summary, once excused on GitHub Actions, run hourly
  on Cloud Scheduler (`consoleCrmDailyDigest` at :05, `consoleWeeklySummary`
  at :10) with the dailies' ninety-minute grace, so each person is told at
  their own hour in their own zone. Both routes beat on every POST, so their
  rows judge a beat that was already there the day they joined.
  **⚠️ A SINGLE PROBE OF THIS ENDPOINT PROVES NOTHING.** It memoizes its
  Firestore read for two minutes **per lambda instance**, and a burst lands
  on many. During the 2026-08-24 incident 36 probes split cleanly — ~19
  instances holding a pre-beat memo at `age 103–105m / 503`, ~17 fresh at
  `age 1m / 200`. Either single answer, taken alone, would have been believed
  and been wrong. Burst, and read the spread.
  **✅ Created since** — policy `9360426648422354663`, confirmed live
  2026-09-14. What follows is the record of what its absence cost.
  **It was owed, and it cost something.** The `scheduled-jobs` row
  in the table above had never been created in Monitoring. Verified against
  the live project on 2026-08-23: `gcloud monitoring uptime list-configs
  --project=aglyn-main` returns **eleven** checks and this is not one of them,
  and no alert policy names it either. The table listed it as watched while
  this note recorded it as owed, twelve paragraphs further down — and the
  table is what people read.
  **What that bought:** `/api/health/crons` answered 503 with
  `campaigns-process-scheduled: job-silent` for **fifty-one hours** and
  nothing said a word. The `Uptime probe` workflow was green every fifteen
  minutes throughout, because it read only `/api/health` — which aggregates
  exactly one check — and GCP was not reading this endpoint at all. Two
  independent gaps, and each one on its own was enough.
  The probe half is fixed (it now reads all seven subsystem endpoints, so a
  `job-silent` verdict fails a run every fifteen minutes). **The GCP half is
  a console action nobody has taken — see
  [Creating the missing `scheduled-jobs` check](#creating-the-missing-scheduled-jobs-check).**
  Until it exists, the endpoint is watched by the staff Health page
  (Staff → Health, `Scheduled jobs`), by the GitHub probe, and by anything
  that curls it; it answers the same 200/503 either way.
- `customer-site` **used to assert on the demo site's own content** — renaming
  the demo site's title away from "Aglyn Demo" turned it red. The render
  canary that replaces it (AGL-2486) asserts a resolved host and a non-empty
  node COUNT instead, so a content edit can no longer page anyone. ⚠️ **The
  repoint is still owed** — see
  [Repointing `marketing-home` and `customer-site`](#repointing-the-two-page-checks).
- Incident emails carry a runbook snippet pointing back at this file. Alert
  fires after 60 s of failure in 2 or more of the 3 probe regions (AGL-2947).
  The region rule, not the duration, is what keeps a single blip in one region
  from paging.

### ⚠️ Four of these checks have been red since 2026-08-21 {#four-checks-red}

**Our own bot protection is failing our own monitors, again — this time the
one that matters.** Measured against the live project on 2026-08-23, pass rate
over the trailing six hours:

| Check | Host | Pass rate |
| --- | --- | --- |
| `console-health`, `console-imaging`, `backup-state`, `signup-volume`, `rate-limiter`, `billing-webhook`, `beacon-heartbeat console` | `app.aglyn.com` | **100%** |
| `tenant-health` | `aglyn.com/api/health` | **0%** → ✅ fixed 08-23 |
| `beacon-heartbeat tenant` | `aglyn.com/api/health/error-beacon` | **0%** → ✅ fixed 08-23 |
| `marketing-home` | `aglyn.com/` | **0%** — fix ready, needs repointing |
| `customer-site` | `demo.aglyn.app/` | **0%** — fix ready, needs repointing |

**Two of the four were fixed on 2026-08-23** by the `Health endpoint bypass`
rule (AGL-2486, option 1 below); expect them back at 100% within two check
periods.

The other two probe **real pages**, which a path bypass cannot reach. Their
fix has SHIPPED but is not applied: `/api/health/render/marketing` and
`/api/health/render/site` render those pages server-side and grade them, under
the bypassed prefix. They stay red until someone runs
[Repointing `marketing-home` and `customer-site`](#repointing-the-two-page-checks),
which needs the authenticated `gcloud` session a build agent cannot hold.

`tenant-health` ran at 100% through 2026-08-20, 3.9% on 08-21, and 0% since.
Every one of the four red hosts is served by `aglyn-tenant`, and every one of
them answers **429 Vercel Security Checkpoint** to an anonymous automated
client:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -A 'Monitor/1.0' https://aglyn.com/api/health   # 429
curl -s -o /dev/null -w '%{http_code}\n' -A 'Monitor/1.0' https://app.aglyn.com/api/health # 200
```

**The cause is known and half-fixed already.** Vercel Bot Protection is set to
*Challenge* on `aglyn-tenant` and `aglyn-docs`. That was found on 2026-08-20
and fixed **for the GitHub probe only**, by sending `x-aglyn-probe` against a
Bypass rule (`withProbeHeaders`, AGL-1611). The GCP uptime checks send no such
header and cannot be given one without storing a shared secret in a second
system — so the same root cause has had four of the eleven external checks red
for three days, with their alert policies enabled the whole time.

**This is worse than it looks, and worse than the missing `scheduled-jobs`
check.** A board with four permanently-red rows is a board people stop reading,
and this file already records what that costs: AGL-1843's permanently-red
backup check was "actively teaching the one person who receives it that a
backup page is noise". Alert fatigue here is not a hypothetical — it is the
condition under which a real `/api/health/crons` outage went unnoticed for
fifty-one hours.

#### What to do, in preference order

1. ~~**Bypass bot protection on the health PATHS of `aglyn-tenant`.**~~
   ✅ **DONE 2026-08-23 (AGL-2486).** Bypass rule `Health endpoint bypass`,
   one `path pre /api/health` group, added with `PATCH` / `rules.insert` and
   declared in `tools/scripts/lib/firewall-posture.mjs`. Those endpoints are
   public, unauthenticated and free of secrets, so challenging them protected
   nothing and broke the only thing watching them; needing no shared secret,
   the fix also covers any monitor chosen later. Verified anonymously:
   `/api/health` and `/api/health/error-beacon` answer **200**, `/` still
   answers **429**. This clears `tenant-health` and `beacon-heartbeat tenant`
   only — the two below are unaffected and still open.
2. ~~**Allowlist Google's uptime checkers by IP.**~~ ⛔ **REJECTED on the
   merits, 2026-08-23.** `gcloud monitoring uptime list-ips` is 54 addresses
   across four regions and Google rotates it. Worse than the maintenance: an
   IP-valued bypass rule is one `check-firewall-posture.mjs` cannot
   meaningfully assert. Pin all 54 in the posture table and every rotation
   reads as drift; leave them out and the rule's scope is not asserted at all.
   A guard that quietly stops guarding is the failure this whole file is
   about.
3. ✅ **DONE — move the RENDER to where the bypass already is (AGL-2486).**
   Two new endpoints under `/api/health` server-render a real page and grade
   it, so Google's checkers reach them through the rule added in option 1 and
   no IP list or shared secret is involved. See
   [Repointing `marketing-home` and `customer-site`](#repointing-the-two-page-checks).
4. **Last resort: put `x-aglyn-probe` in each GCP check's custom headers.**
   It works, but it copies a shared secret into a second system and fixes only
   the monitor that holds it. `probe-headers.mjs` says not to hand this header
   to third parties for a reason.

:::danger Do not "fix" this with a firewall PUT
Editing Vercel firewall config with a `PUT` **wipes bot protection entirely**.
Use `PATCH`, or the dashboard. Turning the challenge off wholesale would make
every check green and would be the wrong fix — the challenge is doing real work
on the pages that are not health endpoints.
:::

**How to know it worked:** the `curl` above returns 200 from an anonymous
client, and the four checks return to 100% within two check periods (10
minutes). Re-run the pass-rate query in
[Verifying the monitor yourself](#verifying-the-monitor-yourself).

### The channel is unverified {#the-channel-is-unverified}

🔴 **`notificationChannels/7043898327231541746` is UNVERIFIED, and every alert
policy in this project points at it** — 14 of the 22 at nothing else.
(Last re-tested before Slack was added; the verification test is a POST and
has not been re-run since.) Establish this from the API, which will
not tell you directly — `verificationStatus` is a valid field path on the
resource and comes back unset, and the unfiltered `GET` does not return the key
at all. The surface that does answer is `getVerificationCode`, which sends no
mail and succeeds only on a verified channel:

```bash
TOK=$(gcloud auth print-access-token); echo "${#TOK}"   # never 2>/dev/null
curl -s -X POST -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' --data '{}' \
  'https://monitoring.googleapis.com/v3/projects/aglyn-main/notificationChannels/7043898327231541746:getVerificationCode'
```

It returns `FAILED_PRECONDITION: Cannot generate a verification code from an
unverified channel.` A `200` with a code means the channel is verified and this
section is stale.

**What it does and does not prove.** It proves the channel never completed
verification. It does not prove mail is being dropped — Cloud Monitoring
exposes no delivery metric or audit record (`monitoring.googleapis.com/*` has
no notification descriptor in this project, and there is no delivery log), so
whether the ~100 violations since 2026-08-14 produced email is not answerable
from any API here. **The one check that settles it takes a human ten seconds:
search the inbox for mail from `alerting-noreply@google.com`.** Nothing found
means the estate has been alerting into a void.

To fix, send the code and complete the round trip — this one *does* mail the
channel's real address, which is why it is not run unattended:

```bash
CH='projects/aglyn-main/notificationChannels/7043898327231541746'
curl -s -X POST -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' --data '{}' \
  "https://monitoring.googleapis.com/v3/$CH:sendVerificationCode"
# then, with the code from that email:
curl -s -X POST -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
  --data '{"code":"<code>"}' "https://monitoring.googleapis.com/v3/$CH:verify"
```

### Verifying the monitor yourself {#verifying-the-monitor-yourself}

The lesson of the fifty-one hours is that a documented monitor is not a
monitor. **Confirm the sink exists before trusting the report.** Both of these
are read-only and need only an authenticated `gcloud` session.

⚠️ **`entries:list` with no `timestamp` in the filter silently returns a recent
window, not everything.** A query for a whole log's history came back with zero
entries and then returned 180 for the same filter with an explicit
`timestamp>=`. Always bound the range, and treat a zero from an unbounded query
as unanswered rather than as an answer:

```bash
# Which checks actually exist? Compare against the table above.
gcloud monitoring uptime list-configs --project=aglyn-main \
  --format='table(displayName,monitoredResource.labels.host,httpCheck.path,period)'

# Which alert policies exist, are enabled, and have somewhere to send?
# A policy with zero notification channels is a check nobody reads.
curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  'https://monitoring.googleapis.com/v3/projects/aglyn-main/alertPolicies?fields=alertPolicies(displayName,enabled,notificationChannels)'
```

And the one that answers "is any of this actually passing", which neither of
the above can tell you — pass rate per check over the last six hours:

```bash
gcloud monitoring time-series list \
  --project=aglyn-main \
  --filter='metric.type="monitoring.googleapis.com/uptime_check/check_passed"' \
  --format='value(metric.labels.check_id)' | sort -u
```

A check listed in this file but absent from the first command is a monitor that
does not exist. A check present in all three but sitting at 0% is a monitor
nobody is reading any more.

### Why `Scheduled jobs` kept going red {#why-scheduled-jobs-kept-going-red}

Read 2026-10-05 from the `scheduled-jobs` GCP policy's violation events, Cloud
Scheduler and Cloud Run logs and the admin audit log (AGL-3580). Nine red windows
in thirty days, and two causes account for eight of them. Neither was a job that
had stopped working.

| Window (UTC) | Length | Cause |
| --- | --- | --- |
| 09-07 07:48 | 5 h 20 min | `reap-unverified-orgs`' one daily run at 06:00 was refused; nothing retried it |
| 09-17 05:54 | 12 min | functions deploy at 05:48 (new function), scheduler calls refused |
| 09-20 04:40 | 14 min | functions deploy at 04:33, scheduler calls refused |
| 09-24 19:10 | 14 min | beta.197 added `consent-group-changes` |
| 09-28 13:09 | 11 min | a new job's function, deployed at 13:12 |
| 09-28 23:37 | 17 min | beta.207 added `operator-alerts` |
| 10-01 10:09 | 42 min | not attributable: no refusal, deploy or new job in the logs |
| 10-02 01:15 | 8 min | beta.221 added `web-risk-recheck` and `security-holds` |
| 10-05 18:39 | 14 min | beta.223 added `transfer-jobs` and `render-monitor` |

1. **A new job was graded against fire times from before it existed.** The
   never-reported grace was one watch window, opened 2026-08-20, so every
   promotion that added a `SCHEDULED_JOBS` row went red within minutes of the
   console going live. The route now keeps `jobFirstSeenAtMs` per job on the
   `watch-window` document, and a job with no mark is judged from whichever
   is later.
2. **A deploy refuses the scheduler for about a minute, and nothing
   retried.** Cloud Run answers "The request was not authenticated" while
   `firebase deploy --only functions` replaces the services. Every-minute and
   fifteen-minute jobs outlast that inside their grace. A daily job whose one
   fire lands in it does not, and reads silent until the next day. The daily
   factory (`consoleDailyCron`) now retries three times, a minute or more
   apart. Only a job that never ran is retried: a route that refuses still ends
   the tick and still reads silent. Since AGL-4341 a job the edge challenges is
   tried again for about twenty minutes inside its run, and fails the run if it
   never gets through.

**The GitHub uptime probe is dispatched by Cloud Scheduler (AGL-3580).** GitHub ran
its own `*/15` schedule four times on 2026-10-05. Since 2026-10-06 the scheduler row
`uptime-probe-dispatch-app` (`7,22,37,52 * * * *` UTC) POSTs to the `/uptime-probe`
route of the Cloud Run service `github-dispatch`, the signup canary's dispatcher
with `GITHUB_WORKFLOW_FILE=uptime-probe.yml`, under the same `github-dispatch`
service account and GitHub App. It was a Cloud Run job until AGL-4121: a job bills
a minute at 1 vCPU for a two-second dispatch, a service bills the two seconds on a
quarter vCPU. `tools/scripts/setup-github-app-dispatch.mjs` owns both rows. To
check it:

```bash
gcloud scheduler jobs run uptime-probe-dispatch-app --location=us-central1 --project=aglyn-main
gh run list --workflow=uptime-probe.yml --event workflow_dispatch --limit 3
```

### Creating the missing `scheduled-jobs` check {#creating-the-missing-scheduled-jobs-check}

**This is the one open item in AGL-1148's "wire an external monitor" step.**
Everything else in the table above exists; this does not, and it is the check
that would have caught the fifty-one hours.

It needs an authenticated `gcloud` session against `aglyn-main`, which is why
it has never been done from a PR — a build agent cannot hold that credential
and should not. It is two commands, or five minutes of clicking.

The endpoint is already correct and already answers 200/503 with
`$.status`, so nothing in the app has to change first. Confirm it before and
after:

```bash
curl -si https://app.aglyn.com/api/health/crons | head -20
```

#### Option A — two commands

Modelled exactly on the existing `backup-state` check and its policy, so the
new one behaves identically to the eleven that already work.

```bash
# 1. The check. 900s to match the other subsystem checks; the endpoint
#    memoizes for 5 minutes, so anything tighter reads the same memo twice.
gcloud monitoring uptime create \
  'scheduled-jobs — app.aglyn.com/api/health/crons status=ok' \
  --project=aglyn-main \
  --resource-type=uptime-url \
  --resource-labels=host=app.aglyn.com,project_id=aglyn-main \
  --path=/api/health/crons \
  --port=443 --protocol=https --request-method=get \
  --validate-ssl=true \
  --status-classes=2xx \
  --matcher-type=matches-json-path \
  --json-path='$.status' --json-path-matcher-type=exact-match \
  --matcher-content='"ok"' \
  --period=15 --timeout=10

# 2. Read back the generated check id — the alert policy filters on it, and
#    it is generated from the display name plus a random suffix, so it
#    CANNOT be predicted and must not be guessed. `name.basename()` prints the
#    bare id; `value(name)` would print the full resource path, and pasting
#    that into the filter below yields a policy that matches no time series
#    and therefore never fires.
gcloud monitoring uptime list-configs --project=aglyn-main \
  --filter='displayName~scheduled-jobs' --format='value(name.basename())'
```

:::caution `--validate-ssl` defaults to FALSE on the CLI
All fifteen existing checks have `validateSsl: true`, because the console
checkbox is on by default — the CLI's is not. Omitting the flag creates the
one check in the set that would keep reporting green through an expired or
invalid certificate on `app.aglyn.com`. Verified against the live configs on
2026-08-28: 13 of 13 `true`.
:::

Then create the policy, substituting the id from step 2:

```bash
CHECK_ID='<paste the id from step 2>'
cat > /tmp/scheduled-jobs-policy.json <<JSON
{
  "displayName": "Uptime failure: scheduled-jobs (app.aglyn.com/api/health/crons)",
  "combiner": "OR",
  "conditions": [{
    "displayName": "Scheduled-jobs check failing",
    "conditionThreshold": {
      "filter": "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.label.check_id=\"${CHECK_ID}\" AND resource.type=\"uptime_url\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 1,
      "duration": "600s",
      "trigger": { "count": 1 },
      "aggregations": [{
        "alignmentPeriod": "1800s",
        "perSeriesAligner": "ALIGN_NEXT_OLDER",
        "crossSeriesReducer": "REDUCE_COUNT_FALSE",
        "groupByFields": ["resource.label.*"]
      }]
    }
  }],
  "documentation": {
    "content": "A scheduled job has stopped being scheduled: it did not run when its own cron said it should (job-silent), has never run since we started watching (job-never-reported), or its marks could not be read (beats-unavailable). Downstream of these jobs are metered billing, GDPR erasures, the audit archive and scheduled publishing. Open https://app.aglyn.com/api/health/crons and read which job is named. Runbook: docs/UPTIME_AND_SLA.md.",
    "mimeType": "text/markdown"
  },
  "notificationChannels": [
    "projects/aglyn-main/notificationChannels/7043898327231541746"
  ],
  "enabled": true
}
JSON

curl -s -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H 'Content-Type: application/json' \
  -d @/tmp/scheduled-jobs-policy.json \
  'https://monitoring.googleapis.com/v3/projects/aglyn-main/alertPolicies'
```

#### Option B — the console, by clicking

1. https://console.cloud.google.com/monitoring/uptime?project=aglyn-main →
   **Create uptime check**.
2. Protocol **HTTPS**, Resource type **URL**, Hostname `app.aglyn.com`,
   Path `/api/health/crons`. **Next.**
3. Response validation: check timeout **10s**; leave **Validate SSL
   certificates** checked (it is on by default here — this is the setting
   Option A has to pass explicitly); **Content matching** on →
   Response content type **JSON**, matcher **Matches JSON path**,
   JSON path `$.status`, JSON path matcher **Exact match**,
   Content `"ok"` (with the quotes). Accepted status codes: **2xx**. **Next.**
4. Alert & notification: create an alert, name it
   `Uptime failure: scheduled-jobs (app.aglyn.com/api/health/crons)`,
   duration **10 minutes**, notification channel the existing email channel
   `7043898327231541746`. **Next.**
5. Title `scheduled-jobs — app.aglyn.com/api/health/crons status=ok`,
   frequency **15 minutes**. **Test** — it should come back green — then
   **Create**.

#### Confirm the new check matches the known-good one

Whichever option you took, diff the created config against `backup-state` —
the check this one was modelled on. Every field but the path, the display
name and the generated id should be identical, so anything else the diff
prints is a mistake worth fixing before you trust the check.

```bash
dump() {  # dump <displayName filter>
  gcloud monitoring uptime list-configs --project=aglyn-main \
    --filter="displayName~$1" --format=json |
    python3 -c 'import json,sys; c=json.load(sys.stdin)[0]; c.pop("name",None); c.pop("displayName",None); c["httpCheck"].pop("path",None); print(json.dumps(c,indent=2,sort_keys=True))'
}
diff <(dump backup-state) <(dump scheduled-jobs) && echo "IDENTICAL apart from path/name/id"
```

An empty diff is the pass. In particular it catches a missing
`"validateSsl": true`, which nothing else in this runbook would surface.

#### Prove it can go red before trusting it

A check that has never been seen to fail is a check nobody has verified. The
cheapest honest test does not require breaking a real job: delete the
bootstrap document and the endpoint reports every job as never having
reported.

```bash
# Re-opens the watch window: `platformCronBeats/<watch doc>` is a plain
# document, not a reserved id, and the next request recreates it.
# Expect a 503 within one probe TTL (5 min), an email within ~10 more.
```

Recreate it by hitting the endpoint once, and the next probe clears. **Name
the clearing event before running any forced-failure test**, and unwind it the
same day — a check left red is a check about to be muted.

### Repointing `marketing-home` and `customer-site` {#repointing-the-two-page-checks}

**These two checks already exist — they are UPDATED, not created.** Both have
been at 0% since 2026-08-21 because they fetch `/`, which bot protection
challenges. The fix is to point them at the render canaries added in
`AGL-2486`, which live under the bypassed `/api/health` prefix:

| check | new path | replaces fetching |
| --- | --- | --- |
| `marketing-home` | `/api/health/render/marketing` | `aglyn.com/` |
| `customer-site` | `/api/health/render/site` | `demo.aglyn.app/` |

:::danger Step 0 — configure the marketing target, or it stays red
The canaries name **no Aglyn host of their own**: the self-host ratchet
forbids it, and a canary hard-wired to `aglyn.com` is dead weight on somebody
else's install. The marketing target resolves
`AGLYN_CANARY_MARKETING_HOST` → `cname--{NEXT_PUBLIC_WORKSPACE_DOMAIN}` →
**nothing**, and nothing is reported as `503 not-configured` rather than a
green it has not earned.

Measured on `aglyn-tenant` 2026-08-23: **both are unset**, so
`/api/health/render/marketing` answers `not-configured` until one is set.
`AGLYN_TENANT_DEMO` *is* set, so `/api/health/render/site` needs nothing.

Set one of these on the `aglyn-tenant` project and **redeploy** — an env var
added without a redeploy does not reach the running deployment:

```
AGLYN_CANARY_MARKETING_HOST=cname--aglyn.com
```

Repointing the check before this is done just moves the red from one cause to
another.
:::

**Confirm both endpoints are green BEFORE repointing anything.** Repointing a
check at an endpoint that is failing tells you nothing you did not already
know, and it costs you the ability to tell "the fix did not work" from "the
page is genuinely broken":

```bash
curl -s -A 'Monitor/1.0' https://aglyn.com/api/health/render/marketing | python3 -m json.tool
curl -s -A 'Monitor/1.0' https://demo.aglyn.app/api/health/render/site | python3 -m json.tool
# Expect: HTTP 200, "status": "ok", checks.render.nodeCount > 0.
# "code": "not-configured"  -> Step 0 above is not done (or not redeployed).
# "code": "not-found"       -> the host resolves nothing; check the cname-- sentinel.
# "code": "rendered-empty"  -> the page really is blank. That is a real outage.
```

**Keep each check's HOSTNAME as it is.** Only the path and the matcher change.
`aglyn.com` and `demo.aglyn.app` both serve these endpoints, and leaving the
hostnames alone means each check still proves DNS, the TLS certificate and
edge routing *for that hostname* — coverage the old checks had and that a
render assertion alone would not replace.

:::note What the hostname does and does not cover
The canary renders a **pinned** host (`AGLYN_CANARY_MARKETING_HOST` /
`AGLYN_CANARY_SITE_HOST`), not one derived from the request's `Host` header —
deliberately, so nobody can make our deployment render an arbitrary host by
choosing a URL. So the hostname you fetch proves DNS/TLS/edge for that name,
while the render half always grades the same two pinned sites.
:::

:::warning The site canary's subject must be a seeded host (AGL-1617)
`siteHost()` still defaults to `demo`, and that default is **known-weak**.
`demo` is not a maintained demo — it is a legacy host in an individual's
personal org with zero seed documents, and it graded green for months while
publicly serving `CLICK ME`, nineteen `hello` nodes, a fake `$9/$29/$79`
pricing table and unresolved `{{Message}}` tokens. Nineteen nodes is a
non-empty tree, so the check was right and the subject was wrong.

The fix is the subject, not the assertion — tightening the canary into a
content match would make every ordinary customer edit page on-call. Point it
at a host whose content comes from version control and is never hand-edited:

```bash
# 1. host first — seeds `showcase` from the brand pack in demo-brands.mjs
node tools/scripts/seed-demo-org.mjs --org <orgSlug> --create-hosts --brands showcase
# 2. env second — only once that host serves
AGLYN_CANARY_SITE_HOST=showcase
```

**Order matters.** Setting the variable before the host exists points the
canary at a 404 and reddens the public status page; changing the `|| 'demo'`
default to `not-configured` before both are done 503s it. Host first, env
second, default third.
:::

Each endpoint answers the ordinary health contract — `200` with
`$.status == "ok"`, or **`503`** when the page fails to render — so the
matcher becomes the same JSON-path matcher the other nine checks use, and
`marketing-home` and `customer-site` stop being special.

```bash
# 1. The ids. `update` takes the CHECK ID positionally, so this is the same
#    name.basename() correction as above — the full resource path is rejected.
gcloud monitoring uptime list-configs --project=aglyn-main \
  --filter='displayName~marketing-home' --format='value(name.basename())'
gcloud monitoring uptime list-configs --project=aglyn-main \
  --filter='displayName~customer-site' --format='value(name.basename())'

# 2. Repoint each one. --validate-ssl is passed EXPLICITLY: both checks carry
#    validateSsl: true today, the CLI default is false, and an update that
#    omits it is exactly how the one check that stays green through an expired
#    certificate gets created.
gcloud monitoring uptime update '<marketing-home id>' --project=aglyn-main \
  --path=/api/health/render/marketing \
  --validate-ssl=true \
  --set-status-classes=2xx \
  --matcher-type=matches-json-path \
  --json-path='$.status' --json-path-matcher-type=exact-match \
  --matcher-content='"ok"' \
  --display-name='marketing-home — aglyn.com/api/health/render/marketing status=ok'

gcloud monitoring uptime update '<customer-site id>' --project=aglyn-main \
  --path=/api/health/render/site \
  --validate-ssl=true \
  --set-status-classes=2xx \
  --matcher-type=matches-json-path \
  --json-path='$.status' --json-path-matcher-type=exact-match \
  --matcher-content='"ok"' \
  --display-name='customer-site — demo.aglyn.app/api/health/render/site status=ok'
```

Then re-run the pass-rate query in
[Verifying the monitor yourself](#verifying-the-monitor-yourself); both should
return to 100% within two check periods (10 minutes at their 5-minute period).

#### Why these can go red, and how that was proved

A canary that cannot fail is worse than the dark check it replaces. `renderHealth`
fails a page that resolves no host, 404s, redirects away, composes an **empty
node tree**, or cannot be loaded at all — a blank page served with a `200` is
precisely the outage a reachability ping calls healthy.
`apps/tenant/specs/render-canary-can-go-red.spec.ts` drives the real handlers
for every one of those shapes on **GET and HEAD alike**, and the assertions
were verified by mutation: making `HEAD` return a hardcoded `200`, grading an
empty node tree as healthy, and grading "could not determine" as calm each
turned exactly the corresponding tests red.

The marker is **structural** — a resolved host and a non-empty node *count*,
never a string from the page. Two reasons: asserting copy would page whoever is
on call for an ordinary content edit, and the endpoint is public, so customer
content must not appear in its body. Both probed hosts are Aglyn's own (`demo`
is the platform demonstration site the middleware falls back to for
`app.aglyn.com` and every preview), so no customer can turn these red.

### What is deliberately NOT watched (the honest list)

- **PLATFORM 5xx — the part of the server error rate still nobody's (AGL-1921).**
  This line used to say the whole server error rate was unwatched. It no longer
  is: since 2026-08-24 `/api/health/server-errors` reports the count of uncaught
  render/route-handler errors across BOTH deployments in a trailing 30-minute
  window.

  ✅ **It reaches a human two ways now, and it did** (re-measured 2026-09-09;
  this paragraph used to say it reached nobody). The **Server errors**
  UptimeRobot monitor was created 2026-08-25 and is one of the eleven that page
  email, SMS and voice; the 15-minute GitHub probe both fails its run and posts
  the red row to Slack `#ci` (AGL-2586). Read live from the status page on
  2026-09-09, **Server errors** went down at **04:07:47** for 2133s — the first
  500 was at 04:02:13 — while `Published sites` and `Marketing site` read
  100.000%, no downtime recorded, through the same ten minutes. So the one
  monitor that noticed was the count, not either page check, and it noticed five
  and a half minutes in against the GCP policy's ninety seconds.

  ⚠️ **Reaching somebody is not the same as seeing the thing.** The endpoint
  counts **5 errors in a trailing 30 minutes** across both deployments, which is
  right for what it counts and structurally blind to a broken ISR regeneration:
  `revalidate = 3600` means at most one error per path per hour, so the
  threshold is not crossed until ten paths fail at once. See
  [Reading the drain](#reading-the-drain).

  What remains unwatched even after that is precisely the set that never
  reaches our code:

  - an error that kills the process before `onRequestError` runs;
  - a platform-level 5xx — a Vercel function timeout, an OOM, a cold-start 502;
  - anything thrown in the edge runtime (middleware), where firebase-admin
    cannot load.

  Those live only in the Vercel runtime log, which retains ~60 minutes and
  drains nowhere — `GET /v2/integrations/log-drains` returns `[]` on both
  `aglyn-console` and `aglyn-tenant` (AGL-1799). A log drain sees all three and
  is still the only thing that closes them. **Do not read the new endpoint as
  more than it is:** it counts errors our own hook observed, which is most of
  what "the server is failing" means and not all of it.
- **Do not paper over any of this with a reachability probe.** The health
  endpoints on this page are correctness signals for the subsystems they name —
  beacon transport, Stripe delivery, backups, rate limiters, and now the error
  count — and each is honest about what it reads. A probe that measures the one
  request it makes is not an error rate, and dressing one up as one would be
  worse than the gap.
- **Vercel function errors and logs.** The same root cause as the row above,
  from the operator's side: a `console.error` written during an incident is
  gone before anyone reads it. **Upgrade path:** Vercel Pro unlocks log drains
  → pipe to GCP Logging → the same alerting stack picks it up.
- **APM / client-side error tracking.** No Sentry or similar. The AGL-1538
  first-party beacon plus Error Reporting covers uncaught browser errors, and
  AGL-1923's heartbeat now covers the beacon itself going dark — but there is
  still no session replay, no breadcrumbs, and no performance tracing, so a
  browser-side *misbehaviour* that never throws is invisible. Post-launch
  decision, tracked in AGL-1148's follow-ups.
- **Stripe's own delivery attempts, from Stripe's side.** `billing-webhook`
  reads them through the API on every probe, but Stripe also has built-in
  endpoint-failure notification (Developers → Webhooks → the endpoint →
  alerting on consecutive failures). It is free, needs no code, and catches
  the case our infrastructure cannot see — an outage in which our probe is
  down too. **It is an account-settings change and has not been made.**
- **Email delivery** (Resend outages) and **DNS**: no synthetic coverage. Each
  has failed loudly rather than silently so far; revisit if that stops being
  true.
- **A page served from a STALE ISR cache while every fresh render fails**
  (AGL-2709). **Answerable now, and still not automated.**
  [The front door](#the-front-door) closed "no monitor fetches a page"; this is
  the state it cannot see, because Next serves the cached document while
  background revalidation throws.

  What answers it is the server-error rate **split by route**, and
  `npm run check:render-errors` is that reader — see
  [Reading the drain](#reading-the-drain). Run against the outage window it
  reports `22x aglyn-tenant /[host]/[[...slug]] status=500` and exits 1; run
  against 2026-09-07, a day carrying **210** drained 5xx that were all health
  contracts reporting degraded, it exits 0.

  ⚠️ **Nothing runs it on a schedule, and nothing can yet.** The repo's service
  account is refused `entries:list` on `aglyn-main` — re-measured 2026-09-09,
  `403 Permission denied for all log views`, on `vercel-runtime` as well as on
  `server-errors` — so no workflow can read the stream. The one-line grant that
  would change that is written out under
  [Reading the drain](#reading-the-drain) and **has not been applied**. Until it
  is, this is a triage tool a person or an agent runs during an incident, and
  the only thing that pages anyone is the GCP policy.
- **Any customer's own site.** Both front doors are hosts Aglyn owns, on
  purpose: a monitor that reds because a customer unpublished a page is a
  monitor people learn to ignore. A per-customer availability signal is not the
  same product as this page and is not attempted here.

### The server-error runbook (AGL-1921)

**What shipped in code, 2026-08-20.** `onRequestError` in
`apps/console/instrumentation.ts` and `apps/tenant/instrumentation.ts` — Next's
own hook for an uncaught error in any render or route handler — reports through
`reportServerError` into a **new `server-errors` log** in `aglyn-main`, under the
same admin credential and the same Cloud Logging transport the AGL-1538 client
beacon uses. Entries carry the `ReportedErrorEvent` `@type`, so Error Reporting
groups them, *and* they are real log entries a log-match policy can page on.

Four properties worth knowing before you tune anything:

- **A deployment reports; a laptop does not** (2026-09-02). `firebase-admin` is
  configured from the root `.env`, which names the platform project, so `nx dev`
  held the same credential production does and wrote to the same log. Measured
  2026-08-31: three parse errors from an interrupted rebase, carrying local
  `file:///Users/.../aglyn/apps/...` stacks, landed in `server-errors` and opened
  the `Server errors: uncaught 5xx` policy — still open two days later while all
  thirteen uptime checks read 100%. `reportServerError` now returns `dropped`
  unless `isDeployedRuntime()`. That is `isDeployedRuntime`, not
  `isProductionDeployment`: a preview's 5xx is a real 5xx served by a real
  deployment, and the `environment` stamp separates it for anyone who filters.

  **The client half gates the same way** (AGL-1925). `reportClientErrors` was
  the original case: measured 2026-08-18, 13 of 17 Error Reporting events over
  a trailing week were not production, and the top-ranked group in the whole
  project was a dev artifact with `http://localhost:4200` frames. That stream
  carries no `environment` stamp at all — the only marker was an absent
  `serviceContext.version` off Vercel, which stopped being a marker once
  `deploymentCommitRef` learned to resolve a commit for self-hosted builds — so
  refusing the write is the only fix that works there.
- **A separate log id, on purpose.** `server-errors`, never `client-errors`. The
  existing `Client error beacon` policy keys on the latter; merging them would
  make it fire for both and force triage to start by asking which it was.
- **The route PATTERN is reported, never the resolved path.** A resolved console
  path carries the org slug and document ids, and this payload leaves our origin
  for a Google log.
- **Writes are budgeted at 60/minute per instance**, with a suppression count
  logged on rollover. The event being watched for is a spike, and a spike is
  exactly when an unbounded reporter turns one incident into a billing incident
  on a $20/month budget. The counter only has to cross a threshold, not be exact.

**What it still cannot see.** It is a fallback, not the fix. It misses an error
that kills the process before the handler runs, a platform-level 5xx that never
reaches our code (a Vercel function timeout, an OOM, a cold-start 502), and
anything thrown in the edge runtime, where firebase-admin cannot be loaded. A
log drain sees all of them.

#### What shipped 2026-08-24 — the READER, which is the half that was missing

The 08-20 arm captured errors and put them somewhere nothing here could read.
That is the shape this repo keeps losing to (`/api/health/crons` was correct
about a broken job for fifty-one hours because nobody asked it), and it was not
a suspicion — it was measured. Against the production credential:

```
POST https://logging.googleapis.com/v2/entries:list
  filter: logName="projects/aglyn-main/logs/server-errors"
→ 403  { "message": "Permission denied for all log views" }
```

The firebase-admin service account can **create** log entries and cannot
**list** them, so no probe in this repo can read back what the hook writes. The
only reader that log can ever have is a GCP alert policy created by hand — step
1 below, still worth doing, and still a click nobody had made.

So `reportServerError` now also counts into a
`rateLimits/serverError_{minute}` marker, and **`/api/health/server-errors`**
grades those counts in the same 200/503 contract as every sibling endpoint.
Four things about it that are decisions rather than details:

- **The count is written FIRST**, above the Logging budget gate, the credential
  check and the fetch — but BELOW the deployment gate above, which is the one
  exception and the only gate that belongs there. Those gates are about a write
  that failed and must still be counted; that one is about a process that should
  not be reporting at all, and a counted laptop error would turn
  `/api/health/server-errors` red for everyone. A beacon whose transport is dead otherwise reports zero
  errors, and it reports it during exactly the incident that killed the
  transport.
- **Unknown is its own state.** A failed marker query is `errors-unavailable`
  and **503**, never "0 errors". `strictNullChecks` is off repo-wide, so a
  swallowed query folding to a confident zero is one `.catch(() => [])` away —
  and on this endpoint that would be the worst bug it could have.
- **Threshold 5 in a trailing 30 minutes**, not zero. Unlike the rate-limiter
  and billing alarms, a healthy day can produce the occasional uncaught error,
  and an alarm that pages on the first one gets muted before the real one
  arrives. `SERVER_ERROR_ALARM_MAX_ERRORS` retunes it without a deploy.

  ⚠️ It is therefore blind to a **broken ISR regeneration**, and lowering the
  number is not the fix (AGL-2709). A count across both deployments cannot
  distinguish "one page route is failing every time it regenerates" — at most
  one error per path per hour at `revalidate = 3600` — from a quiet day. The
  signal that can is the same 5xx **split by route**:
  [Reading the drain](#reading-the-drain).
- **Cost is bounded by coalescing, not by dropping.** Errors accumulate in
  process and land at most once per five seconds per instance — twelve writes a
  minute at worst — with the first error of each minute written immediately so a
  lone error is never invisible. Nothing is rounded down.

**Who reads it, concretely:** `.github/workflows/uptime-probe.yml` (every 15
minutes, from GitHub's runners, and a 503 fails the run); the external
UptimeRobot keyword monitor once pointed at it; and `docs.aglyn.com/status` once
the URL is in `DOCS_STATUS_TARGETS`. The list it is on
(`tools/scripts/lib/uptime-targets.mjs`) is now guarded in BOTH directions —
`evaluateSubsystemReaders` fails the suite on a health endpoint nothing probes
*and* on a watched path no app serves.

:::note A subsystem 404 reads `PEND`, not `DOWN`
The watch list lives on `main`; the probe hits **production**, promoted
separately. Between merge and promotion the probe asks for a route that build
does not serve. A 404 on a subsystem path *while that target's root is UP* is
therefore reported `PENDING — promote main` and does not fail the run. It is
narrow on purpose (never the root, never a non-404, never while the root is
down), and the review-time `missing` check above is what stops a deleted route
hiding behind it forever.
:::

#### Reading the drain — the 5xx rate split by route (AGL-2709) {#reading-the-drain}

The question a page fetch cannot answer: **is the render throwing while the
cache serves?** `/api/health/server-errors` cannot answer it either, and the
arithmetic says why rather than the taste. The catch-all page carries
`export const revalidate = 3600`, so a broken regeneration produces at most
**one error per path per hour**. The threshold is **5 in a trailing 30
minutes**. Nothing crosses it until ten distinct paths are failing at once, and
the shape being watched for is one deployment quietly failing to regenerate.
That endpoint is correctly tuned for what it counts — every uncaught error
across both deployments, route handlers included — and is structurally blind to
this.

The Vercel log drain is not. It records the route pattern, so:

```bash
npm run check:render-errors                                  # last 60 minutes
node tools/scripts/check-render-errors.mjs --minutes 30
node tools/scripts/check-render-errors.mjs \
  --since 2026-09-09T04:00:00Z --until 2026-09-09T04:15:00Z
```

Exit **0** clean, **1** a page route 5xx'd, **2** the question could not be
asked — the third is load-bearing, for the same reason `serverErrorsHealth`
answers `errors-unavailable` rather than zero.

**Proved both ways, against production's own record.** The outage window — this
is `main` at `ada762669` (v1.0.0-beta.102) running in production, promoted as
`8c834a0`, which is the `serviceContext.version` on every one of the matching
`server-errors` entries:

```
render errors · 2026-09-09T04:00:00Z .. 2026-09-09T04:15:00Z
  ERRORS 22 page-route 5xx on 1 route(s) — a cached 200 is not evidence the render works
     22x aglyn-tenant /[host]/[[...slug]] status=500
        2026-09-09T04:02:13Z .. 2026-09-09T04:09:16Z  hosts: aglyn.com, demo.aglyn.app
  exit 1
```

and 2026-09-07, a day with **210 drained 5xx in it** and nothing wrong:

```
render errors · 2026-09-07T00:00:00Z .. 2026-09-08T00:00:00Z
  CLEAN no page-route 5xx (0 handler · 210 health-contract 503 not graded)
  exit 0
```

:::danger That stream was 91% deliberate 503s
Over the 48 hours to 2026-09-09 the drain forwarded **251** entries into
`vercel-runtime`. **229 were `/api/health/*` answering 503** — `crons` 113,
`funnel` 73, `server-errors` 18 — which is not a failure at all: 503 is what
`healthHttpStatus` returns the moment a check reports degraded. The remaining
**22** were the outage.

The policy on that log (`Server errors: Vercel runtime 5xx via log drain`,
filter `logName=~"vercel" AND severity>=ERROR`, one notification an hour) mails
about all of them. `/api/health/crons` was _correct_ about a broken job for six
hours on 2026-09-07; that is six hours of "Server errors" mail about a working
health check, landing in the same single mailbox that then had to notice 04:02
on 2026-09-09.

`isHealthContractEntry` in `vercel-log-drain.ts` now declines to forward a clean
health-contract 503, narrowed exactly as the lockdown-notice exemption is: only
a clean 503, never a 500, never `statusCode -1`, never a `fatal` line. It
removes a **duplicate**, not a signal — every `/api/health/*` route both apps
ship already has a monitor reading it, and `evaluateSubsystemReaders` fails the
build if one ever does not.

⚠️ **The receiver runs from `cloud/log-drain` on Cloud Run and bundles this
library at build time, so the change does not bite until it is redeployed.**
Nothing in this repository has redeployed it. `check-render-errors.mjs` applies
the same exemption on the reading side, so a window spanning the redeploy still
reads correctly either way.
:::

**False alarms, stated plainly.** The grader tolerates **zero** 5xx on a page
route, which is measured rather than brave — the organic rate over the 48-hour
production record above is exactly zero outside the incident, the same argument
the rate-limiter and billing alarms make for their own zero. But at zero, a
single transient page 500 (one Firestore deadline inside one render) reads red.
That is right for a triage tool somebody runs while asking the question, and
wrong for a pager. If this is ever wired to one, pass `--tolerated 2` and give
it a sustained-failure window; do not point a 15-minute notifier at the default.

:::caution No credential in this repo can run it unattended
The service account is **refused**:

```
POST https://logging.googleapis.com/v2/entries:list
  filter: logName="projects/aglyn-main/logs/vercel-runtime"
-> 403  { "message": "Permission denied for all log views" }
```

Re-measured 2026-09-09, on `vercel-runtime` as well as on `server-errors`. So
the script falls back to a person's own Application Default Credentials, which
is what makes it usable during an incident today and is why nothing schedules
it.

The grant that would change that — **proposed, NOT applied by anything in this
repository**:

```bash
# Read-only. `logging.viewer` covers entries:list on the _Default bucket,
# which is where both drain logs live. Run as an owner of aglyn-main.
gcloud projects add-iam-policy-binding aglyn-main \
  --member="serviceAccount:$(grep -m1 '^FIREBASE_CLIENT_EMAIL=' .env | cut -d= -f2- | tr -d '\"')" \
  --role="roles/logging.viewer"

# Then confirm the refusal is gone before wiring anything to it:
npm run check:render-errors -- --minutes 15
```

Only after that is it worth adding a row to `.github/workflows/uptime-probe.yml`
— and read the false-alarm paragraph above first.
:::

#### Ordered steps — the account owner

**No GCP or Vercel resource was created for any of this.** Steps 1–4 are free;
step 5 onward costs money and is a decision, not a task.

1. **Free, 2 minutes: point the external monitor at the new endpoint.** In
   UptimeRobot add a **keyword** monitor (never plain HTTP) on
   `https://app.aglyn.com/api/health/server-errors`, keyword `"status":"ok"`,
   alert when **not** found, 5-minute interval — the same shape as the other
   ten. This is the arm that emails you; the GitHub probe only records.

   **Name it exactly `Server errors`, and leave it on the public status page.**
   Both halves are load-bearing rather than cosmetic. The status page's monitor
   API returns `url: null`, so a NAME is the only thing any checker can key on,
   and AGL-1921 now carries an `aglyn-check` block asserting that this name
   appears — so `check:external-facts` notices the moment this step is done and
   says so on the issue. A different name reads as *still not created*; a
   monitor kept off the status page is invisible to it entirely.

   Verify with the `getMonitorList` command above: **ten** names today, eleven
   after, and `Server errors` among them. Confirmed absent 2026-08-24 — this
   step has not been done.
2. **Free, 1 minute, and YOUR call: a status-page card?** Appending the same URL
   to `DOCS_STATUS_TARGETS` on the `aglyn-docs` Vercel project renders a card on
   `docs.aglyn.com/status`. It is the one arguable case in the card policy above
   — a spike is genuinely customer-visible, but the endpoint aggregates both
   deployments, so a console-only spike would tell site owners their sites are
   down. Read item 6 of that policy and decide; step 1 already covers alerting
   us either way.
3. **Free, 5 minutes: prove the alarm fires, before trusting it.** Set
   `SERVER_ERROR_ALARM_MAX_ERRORS=-1` on `aglyn-console` and redeploy: zero
   errors is still over a negative threshold, so the endpoint reports
   `server-error-spike` and **503**s without anyone breaking a real route.
   Confirm the UptimeRobot email arrives and the status card flips, then remove
   the variable. An alarm nobody has seen fire is an alarm nobody should trust.
4. **Free, and still worth doing: an alert policy on the log.** The GCP side is
   independent of the endpoint above and catches the case where the console
   itself is down. In `aglyn-main` → Monitoring → Alerting, create a
   **log-based alert** on

   ```
   logName="projects/aglyn-main/logs/server-errors" AND severity>=ERROR
   ```

   Notify the existing email channel `7043898327231541746`. Start it as a *log-match*
   (pages on the first entry) for the beta window — volume is near zero today,
   so a first-error page is informative rather than noisy — and convert it to a
   counter with a threshold once a baseline exists. Log-based metrics and alert
   policies are not separately billed; the log entries themselves fall under the
   Logging free tier at this volume.

   Optional, also free: grant the firebase-admin service account
   `roles/logging.viewer` on `aglyn-main`. That is what the 403 above is, and
   with it a future probe could read the log directly as a second, independent
   reader. Not required for anything shipped.
5. **The real fix: two Vercel log drains pointed at our own receiver.**

   :::warning This step used to say "add a drain to GCP Logging". It was wrong.
   **Vercel has no native GCP Logging destination.** A log drain POSTs to an
   HTTPS endpoint *you host*; the marketplace destinations are Dash0, Datadog,
   Splunk, S3 and friends, none of which is Cloud Logging. Anyone following the
   old instruction would have gone looking in the dashboard for a picker that
   does not exist and concluded the plan was wrong rather than the doc. The
   endpoint is now written and shipped — see **the receiver** below.
   :::

   Log drains require **Vercel Pro**; team `aglyn` is on `pro` as of
   2026-08-25, so the plan precondition (AGL-723) is met. Both projects still
   return `[]` from `GET /v2/integrations/log-drains` — that empty array is the
   current evidence of the gap, so it is also the check that the drain took.

   **Before creating either drain**, set both variables on the **console**
   project (Production) and redeploy, because the receiver fails closed and a
   drain created against an unconfigured endpoint just delivers 403s until
   Vercel disables it:

   | variable | value |
   | -- | -- |
   | `VERCEL_LOG_DRAIN_SECRET` | `openssl rand -hex 32`; paste the SAME value into each drain's *Signature Verification Secret* field |
   | `VERCEL_LOG_DRAIN_VERIFY` | the `x-vercel-verify` token Vercel shows beside the endpoint URL |

   Then, per project (`aglyn-console` **and** `aglyn-tenant`) — Team Settings →
   Drains → Add Drain → Logs → Custom endpoint:

   - **Endpoint URL** the Cloud Run receiver,
     `https://log-drain-receiver-543499566626.us-central1.run.app` — ONE
     receiver for both projects, and it must NOT be a Vercel project (see
     "Why the receiver is not on Vercel" below). Each entry carries its own
     `projectId`, so the two projects never blur.
   - **Format** `ndjson` (`json` also parses; the receiver reads either).
   - **Sources** `lambda`, `edge`, `external` — the runtime tiers. **Not**
     `build` or `static`: a build log has no status code, and a static 5xx is
     the CDN's, not ours.
   - **Environments** `production` only. Preview 5xx are expected and would
     page on unfinished work.
   - **Sampling** none (100%). Sampling a rare error is how you miss it. ⛔ Do
     not reach for sampling as a cost or loop control regardless: measured
     2026-08-26, a single `{environment:"production", rate:0}` rule with no path
     prefix — literally "drop everything" — moved delivery volume from 31 to 32
     per five minutes. The whole `schemas.log` filter block (`sources`,
     `environments`, `sampling`) is accepted by the API, echoed back on `GET`,
     and never applied.
   - **Filter** (AGL-4121) the OData filter below. This one IS applied, and it
     is the cost control: measured 2026-11-01 with a shadow drain, deliveries
     fell from about 60 a minute to about 6, and 34 forwarded errors in the
     previous 30 days all carried a 5xx `proxy.statusCode`.

     ```text
     not (log/statusCode ge 200 and log/statusCode lt 500)
     ```

     ⛔ **Do not tighten this to `log/statusCode ge 500`.** `log/statusCode`
     reads `proxy.statusCode`, and Vercel leaves that undefined on streaming
     function logs and edge logs, so the strict form drops a crash whose only
     signal is a top-level `statusCode: -1` or a `fatal` line, the entries
     `isServerErrorEntry` exists to catch. The exclusion form removes only
     logs PROVEN healthy and lets everything unknown through to the receiver's
     gate. It also keeps step 8's watcher meaningful: that alert fires after an
     hour with no deliveries, which a strict filter would trip every quiet hour.

   Equivalent REST payload, if you would rather not click — note the current
   endpoint is `POST /v1/drains`; `POST /v2/integrations/log-drains` is
   deprecated and rejects anything but an OAuth2 integration token:

   ```jsonc
   // POST /v1/drains?teamId=…   (current shape, one call per project)
   {
     "name": "aglyn-console-runtime-5xx",
     "projects": "some",                    // required ALONGSIDE projectIds
     "projectIds": ["<aglyn-console or aglyn-tenant project id>"],
     "schemas": { "log": { "version": "v1" } },
     "delivery": {
       "type": "http",
       "endpoint": "https://log-drain-receiver-543499566626.us-central1.run.app",
       "encoding": "ndjson",
       "headers": {},                       // required, even when empty
       "secret": "<the same VERCEL_LOG_DRAIN_SECRET>"
     },
     "filter": {                            // PATCH /v1/drains/<id> takes this too
       "version": "v2",
       "filter": {
         "type": "odata",
         "text": "not (log/statusCode ge 200 and log/statusCode lt 500)"
       }
     }
   }
   ```

   Both drains share ONE secret because they share one receiver, which knows a
   single `VERCEL_LOG_DRAIN_SECRET`. Recreating either must copy the secret out
   of the surviving one, or the receiver fails closed on everything. Vercel
   probes `delivery.endpoint` at create time, so the endpoint must already be
   live and answering 200 to an unsigned empty body.

   Verify the same way the gap was measured: `GET
   /v2/integrations/log-drains` per project, now non-empty.

   ### Why the receiver is not on Vercel

   It was, at `apps/console/app/api/log-drain/route.ts`, from 2026-08-25 to
   2026-08-26 — and the `aglyn-console-runtime-5xx` drain watched
   `aglyn-console`. **A delivery POST is a request to whatever hosts the
   receiver, and a request produces a log**, so every delivery manufactured its
   own next input: 695K invocations in nine hours, ~21/sec, billing at once on
   function invocations, function duration, edge requests, observability events
   and drains volume, and projecting to ~$250–300/month.

   The route's own filters (drop the receiver's path, drop `level: "warning"`)
   were real and are still in the gate — but they cut the WRITE, and the cost
   was the DELIVERY. Nothing inside a receiver can decline to be requested.

   The loop is *positional*: it exists exactly when a drain's watched project is
   also the receiver's host. So the receiver moved to `cloud/log-drain` on Cloud
   Run, which no drain watches. That also removes a hop — the data was always
   destined for Cloud Logging in `aglyn-main` — and swaps the Firebase admin
   credential for Application Default Credentials.

   ⛔ **Never point a drain at an endpoint hosted on a project that drain
   watches**, and do not try to solve it with drain configuration.

   **The receiver** (`cloud/log-drain/server.mjs`, on Cloud Run in `aglyn-main`)
   is what makes this cost nothing much:

   - **It verifies `x-vercel-signature`** — HMAC-SHA1 of the *raw* body keyed
     by `VERCEL_LOG_DRAIN_SECRET`, timing-safe compared — and **fails closed**.
     Unset secret, missing header or wrong value: nothing is written, ever.
   - **It filters to server errors BEFORE writing, and this is the whole cost
     story.** A drain streams *every* request log for both projects; writing
     all of them would turn a ~$20/month monitoring budget into a real bill.
     Forwarded: `statusCode >= 500`, `proxy.statusCode >= 500`, `statusCode
     === -1` (documented as a crashed lambda — the OOM case the hook cannot
     see), and `level`/`type` of `fatal`. Dropped unwritten: everything else,
     including plain `level: "error"` console lines (the hook already covers
     our own thrown errors properly) and `proxy.statusCode === -1`, which is
     *background ISR revalidation* and would otherwise forward healthy traffic
     forever. On a healthy day this endpoint writes nothing at all.
   - **It exempts the lockdown notice's deliberate 503** (2026-09-02).
     `apps/tenant/app/api/locked/route.ts` answers a takedown or a
     bandwidth-cap with a real 503 on purpose — answering 200 would tell
     crawlers and uptime checks a suspended site is fine — and the middleware
     rewrites *every* path of a locked host to it. Forwarded, one suspended
     host being crawled emits a 5xx per request, forever, into an arm whose
     only consumer is an alert policy: the policy fires on a working feature
     and the next real incident arrives in a stream that is already red.
     Measured 2026-09-02 on `acme.aglyn.app`. The exemption is narrow — path
     matched exactly, and only a clean 503. A 500 the handler threw, a
     `statusCode -1`, or a `fatal` line still forward, because those mean a
     locked host is serving nothing at all.
   - **It writes to `vercel-runtime`, not `server-errors`.** The latter is the
     `onRequestError` hook's log and step 4's policy keys on it; merging would
     count one incident twice and make triage start by asking which arm saw
     it. Same discipline that keeps `client-errors` and `server-errors` apart.
   - **It cannot feed back on itself, structurally.** It runs on Cloud Run,
     which no Vercel drain watches, so its own request logs are never drained
     anywhere. The two older guards remain as defence in depth for anyone who
     mounts this gate on a Vercel route again: entries whose path is
     `/api/log-drain` are dropped *before* the 5xx gate, and every line the
     module logs about itself is a `console.warn` (`level: "warning"`), which
     the 5xx gate drops on a second, independent property.
   - **Its gate is BUNDLED from the workspace, not reimplemented.**
     `cloud/log-drain/prepare.mjs` vendors the compiled
     `vercel-log-drain.js` and `vercel-drain-signature.js` out of
     `nx build tenant-data-admin`, so `vercel-log-drain.spec.ts` and
     `vercel-drain-signature.spec.ts` still cover the code that actually runs.
     It has zero npm dependencies, and `prepare.mjs` fails the build if either
     module ever gains a static import beyond `node:`.
   - **Its cost is bounded and its lossiness is reported.** 60 entries per
     minute per instance, the same budget `reportServerError` uses; overflow
     increments a counter that is `console.warn`ed as a summary when the
     window rolls, and every response body carries `suppressed`.
   - **It answers 200 on an accepted delivery whatever happens downstream.**
     Vercel disables a drain that fails more than 80% of deliveries or 50
     times in an hour, so a receiver that 5xx'd during a Cloud Logging wobble
     would switch the monitor off mid-incident.
   - **It sends no more than the shipped beacons do.** No request bodies, no
     `proxy.path` (that one carries the query string), no client IP, user
     agent or referer. The route *pattern*, status, host, region, project and
     a 1 KB-clamped message — the last is where `Task timed out after 10.01
     seconds` lives, which is the entire triage value of the platform-5xx case.
6. **The policy this issue originally specified — LIVE.**
   `projects/aglyn-main/alertPolicies/14031689508473384486`, "Server errors:
   Vercel runtime 5xx via log drain (AGL-1921)", a `conditionMatchedLog` on

   ```
   resource.type="global" AND logName=~"vercel" AND severity>=ERROR
   ```

   notifying `.../notificationChannels/7043898327231541746`, rate-limited to
   one notification an hour with a seven-day auto-close — the same strategy
   the two sibling log-match policies use. It extracts `route`, `status`,
   `vercel_project` and `environment` as labels so the mail names the failing
   route without a console round trip.

   **`severity>=ERROR` and not `httpRequest.status>=500`, deliberately.** A
   crashed lambda (`statusCode: -1`) and a `fatal` entry have no HTTP status
   to report, so they land with `httpRequest.status` absent and the narrower
   filter misses them — the subset the other two arms are worst at seeing.
   Every entry in this log is already a server error by construction (the
   receiver's gate discards the rest before writing), so `severity>=ERROR` is
   not the blunt instrument it would be on a raw log. Both forms were measured
   against the live log before the policy was created and matched the same 180
   entries; the severity form is the one that also covers the crash class.

   A threshold policy over a log-based counter metric was the original
   proposal. The match form was taken instead because it needs no derived
   metric to exist first, and because the volume does not warrant a rate
   threshold: 180 entries in seven days, against ~7K filtered drain deliveries
   a day (34K unfiltered, before AGL-4121).
   If that ratio changes, a counter metric grouped by project is the next
   step, not a tighter match filter.
7. **Then reconcile the three.** With the drain live it sees a superset of what
   the hook sees, and keeping every arm at page level would triple-page. Keep
   them all — the hook and its endpoint survive a Vercel outage and a plan
   downgrade — but let the drain's policy be the one that pages, and demote the
   other two to the counter form.

All three arms are live. Both drains exist and are enabled —
`aglyn-console-runtime-5xx` and `aglyn-tenant-runtime-5xx`, on team
`team_JFfQodGE8VhCAZM6usYTu54M`, both delivering to the Cloud Run receiver —
and step 6's policy pages on what they deliver. Verify the drains by their
`delivery.endpoint` and `status`, never by assuming: an endpoint nobody is
delivering to is a monitor that reports silence.

8. **The watcher-of-the-watcher.** `alertPolicies/15663465441534996183`, "Log-drain
   receiver is not receiving", a **`conditionAbsent`** on

   ```
   metric.type="run.googleapis.com/request_count" AND resource.type="cloud_run_revision"
     AND resource.label.service_name="log-drain-receiver"
   ```

   summed across response classes and revisions, firing after **3600s** with no
   data. **Do not remove this as redundant with step 6** — it is the only thing
   that can report that step 6 has gone deaf.

   **Absence, not error rate, and that is the whole point.** A policy on the
   receiver's error rate cannot fire when the receiver is down: no requests
   means no 5xx responses means no data means no threshold is ever crossed. The
   failure worth catching emits *no signal at all*, so the condition has to be
   about missing data. `request_count` is the right series because it is written
   on every delivery whatever the outcome, and goes absent exactly when the
   service stops being reached — deleted, failing to start, or drains disabled
   by Vercel after repeated delivery failures.

   Summing across revisions matters: a routine deploy retires one revision and
   starts another, and a per-revision condition would read that as an absence.

   **Sized against measurement, not guesswork:** floor 568 requests/hour over 24
   hours, median 666, no empty hours. One hour of true silence is far outside
   normal quiet.

**The tenant drain has delivered nothing, and that is not yet proof of
anything.** `aglyn-tenant-runtime-5xx` has produced zero entries since it was
created. It is correctly configured — project id `QmVstR8xiYtabTkVo2t9NNsiYY72nSTbNr1MGDLffzZeLn`
confirmed against the project list as `aglyn-tenant` (an old-format id, not a
typo), `status: enabled`, no `disabledAt`, sources `lambda`+`edge`,
environments `production`, same endpoint the console drain uses successfully —
and the receiver has logged zero warnings across ~45K deliveries, so nothing is
being dropped on our side.

It cannot be settled from here, and these were tried:

- **Vercel exposes no per-drain delivery counter.** `/v1/drains/{id}/deliveries`
  and `/events` both 404; the drain object carries no delivery fields.
- **Deliveries are not attributable at the receiver.** Every request carries the
  same `VercelDrain/1.0` user agent, from 177 distinct ephemeral source IPs
  across 200 consecutive deliveries.
- **The gate writes nothing per delivery** — by design, for cost — so a
  non-5xx tenant delivery leaves no trace in Cloud Logging.
- **The 9.4-hour window when only the tenant drain existed** (2026-08-25T16:37
  → 2026-08-26T02:00) predates the Cloud Run receiver's first boot at
  2026-08-26T03:55, so it cannot serve as an isolation test.

**To settle it:** read per-drain delivery status on the Vercel Drains page,
which the API does not expose; or compare `aglyn-console`'s own production
request volume in Vercel observability against the receiver's ~16K
deliveries/day — if console alone accounts for all of it, the tenant drain is
delivering nothing.

**What stays blind even with all three arms live**, so nobody reads this
section as "the server tier is covered":

- **A Vercel-side outage.** If the platform cannot run our functions it also
  cannot deliver a drain; the external uptime monitors are the only arm that
  survives that, which is why steps 1–4 stay in place rather than being
  replaced by the drain.
- **The receiver being down.** Both drains deliver to the one Cloud Run
  service, so an outage there silences both at once. Vercel retries and then
  disables a drain that keeps failing, so a long receiver outage can require
  re-enabling the drains by hand afterwards — check the Drains page after any
  receiver incident. The receiver has its own alert: policy
  `15663465441534996183` (*Log-drain receiver is not receiving*) fires after an
  hour with no requests.
- **Anything below 500.** A route answering 200 with a broken body, a 403 storm
  from a bad rule, a 404 spike from a lost route: none is a server error and
  none of the three arms sees it.
- **Deliberate drops.** `level: "error"` console lines and anything past the
  60/minute/instance budget are not forwarded — the budget reports itself, but
  the reading is "at least this many", never "exactly this many".
- **Preview deployments**, excluded by the drain's `environments` above.

**Marginal cost of the 08-24 arm: effectively zero.** Firestore writes are
bounded by coalescing at ≤12/minute/instance and only during an incident (~$0.02
per sustained hour across a five-instance fleet at the $0.18/100k write price);
the probe reads at most 60 documents once per five minutes per instance
(~$0.0002/hour); the endpoint adds no GCP resource and no log ingest. The
Logging writes it sits beside were already budgeted at 60/minute/instance.

### Cost and plumbing

Everything above sits in the Cloud Monitoring free tier: ~300k uptime
executions/month against a 1M free allowance, alert policies and the email
channel are free, and the backup probe is one metadata-only REST call per
15 minutes. **Expected marginal cost: $0.** (Budget guard: the existing
`aglyn-main monthly spend` $20 alert.)

Measured 2026-08-18, because two readings of this were in circulation and
they are not the same quantity:

- **Metric points are not executions, and they are not billable here.** The
  `check_passed` timeseries carries ~430 points/hour for a 5-minute check and
  ~144/hour for a 15-minute one (6 checker locations × 6 samples per period),
  which totals ~2.1M points/month across the eleven checks. That number is
  real and it is *not* a cost: uptime-check metrics are Google system metrics,
  free to ingest. Confirmed directly rather than assumed —
  `monitoring.googleapis.com/billing/samples_ingested` and
  `billing/bytes_ingested` both return **no data at all** for `aglyn-main` over
  a 30-day window, i.e. this project ingests nothing chargeable.
- **Executions are the billable dimension** — 1M free per project per month —
  and the point count above does **not** settle how many there are. Read one
  way (one request per location per period) the checks come to roughly
  430k/month, about 43% of the allowance; read the other (one request per
  sample) they come to ~2.1M and we would be 1.1M over, which at $0.30/1,000
  is roughly $330/month. **The bill decides between those, and the bill says
  the first one.** A $330 line would have been shouting through the
  `aglyn-main monthly spend` $20 budget alert every month; it has not. Treat
  the headroom as real but not precisely known.
- **Re-read 2026-08-28, and the config had moved underneath the numbers
  above.** There are now **thirteen** checks, not eleven, and every one is
  pinned to three regions (`USA_VIRGINIA`, `EUROPE`, `ASIA_PACIFIC`) rather
  than the six the sample-density figure assumes. On the low reading that is
  summing `regions × (30d / period)` per check = **233,280 executions/month,
  ~23% of the allowance** — roughly half the 43% above, because halving the regions
  halved the executions. Count the regions from `selectedRegions` on the live
  configs before re-deriving any of this; the default is all of them and the
  flag that narrows it is `--set-regions`.
- Consequently the proposed `marketing-home` / `customer-site` 300s → 600s
  relaxation is **not worth making for cost reasons**. If we are on the low
  reading it saves nothing billable at all; if we are on the high reading it
  saves ~10% of an overage that would be visible in the budget alert and is
  not. Either way it halves sample density on the two customer-visible checks
  to buy headroom nobody is short of. Change the period if 10-minute detection
  is genuinely acceptable for those two pages — not to save money.
- Not verified here: the invoice itself. The billing account has no BigQuery
  billing export configured and neither the Cloud Billing API nor Monitoring
  exposes invoice lines, and there is no browser in the loop. **One look at
  Billing → Cost table, filtered to Cloud Monitoring, closes this for good** —
  it is the only thing that turns the inference above into a measurement.

The backup probe needed one IAM grant:
`roles/datastore.backupsViewer` (backups get/list, nothing else) to
`firebase-adminsdk-fcgi3@aglyn-main.iam.gserviceaccount.com` (2026-08-13).
The exports probe needs `storage.objects.list` on the export bucket, which
the same service account's pre-existing project-level `roles/storage.admin`
already covers; the export cron's own grants are documented in
`docs/DISASTER_RECOVERY.md`.

Checks and policies were created via the Monitoring REST API; to inspect or
edit, the console UI is fine, or
`gcloud monitoring uptime list-configs --project=aglyn-main`.

## Signup and sign-in: three monitors that could not see it (AGL-2583)

**Read this before trusting a green next to the word "signup".** Account
creation was refused for every visitor on the platform from Sep 1 (launch day)
to Sep 4 — AGL-2581 — and no alert fired. Three checks existed and each
measured an adjacent quantity:

1. `/api/health/signups` asked whether org creation was running at WAVE
   volume. **Zero signups is its healthiest possible reading**, so the monitor
   named "signups" reported green precisely because nobody could sign up.
2. The refusal check counted `signupRefused_` markers, whose only writer was
   the rate limiter. `beforeSignupCreate` decides on the Identity Platform
   path, in front of everything the limiter can see, and wrote no marker.
3. The refusal's sole trace was a `logger.warn` on Cloud Run stderr, which
   nothing alerts on.

Four things changed.

### The check is named for what it measures

`/api/health/signups` → **`/api/health/signup-volume`**, with three checks in
one body: `signupVolume` (the wave), `signupRefusals` (refusals, including the
fail-closed ones) and `signupDrought` (below). A fourth, `signupLanding`, was
added by AGL-3725 and is described after the drought.

**The old path still answers**, served by a thin alias — not a redirect, since
this repo's own probe refuses to follow a `3xx` and would report one as an
outage (AGL-786). So the GCP `signup-volume` uptime check, any self-hoster's
monitor and anything else already pointed at `/api/health/signups` kept
working with no reconfiguration. Repointing it at the new path is tidier and
optional; the GitHub probe watches BOTH, so the compatibility path is
continuously exercised rather than merely tolerated.

### The drought: zero accounts WHILE people were TRYING

Zero is meaningless without a denominator — a quiet Tuesday night and a total
outage produce the same number. `signupDrought` reds when at least
`MIN_SIGNUP_TRAFFIC_FOR_DROUGHT` attempts (3) to create an org arrived in the
trailing hour and **not one account came out of it**.

**Where the denominator comes from.** `/api/orgs/create` increments a
`rateLimits/signupAttempted_{minute}` marker at the top of the handler — after
the caller is known to be a real authenticated session, before every refusal
below it — so the marker means "somebody asked for an org" whatever the answer
turns out to be. A count and a timestamp and nothing else. No visitor, no IP,
no referrer; the health body that reads it is public.

Writing it BEFORE the outcome is what makes this stronger than the refusal
check beside it: `signupRefusals` counts what the route chose to turn away, so
a request that 500s, hangs, or dies in the platform between the limiter and
the write leaves no refusal at all — and leaves an attempt with no org.

> **It used to count page SERVES, and that was wrong (AGL-2714).** The
> denominator was a hit on `/api/lockdown-status?feature=signups`, which the
> signup page fetches on every render — so it counted lookers: crawlers, link
> previews, a reader who closed the tab. On 2026-09-09 it paged "Signups is
> down" on an hour with six such hits and no account, while the signup page
> rendered clean, the lockdown was off, all seven auth doors were green and
> not one signup had been refused. One of the six hits was the diagnostic page
> load made while investigating the alert. At this platform's conversion rate
> a quiet hour and a broken door produced the same reading, so no threshold on
> serves could separate them — the quantity was wrong, not the number.
>
> Serves are still read and still reported as `signupPagesServed`, as context.
> They cost nothing extra and they answer the second question an on-call
> person asks: was anybody even looking.

**Deliberately not GA4**, despite the numbers being there. Its API needs a
service account and an OAuth round trip from a public health route, its data
lands hours late, and a monitor that depends on an analytics vendor reports an
outage every time that vendor has one.

**The denominator under-counts, on purpose.** The lockdown answer is
edge-cacheable for a minute, so a burst of arrivals behind one CDN node can
land as a single origin hit. That direction is safe: under-counting can only
make the alarm quieter, and it cannot invent traffic that did not happen, so it
cannot invent an outage.

Forced failure, to prove the alert path: set `SIGNUP_DROUGHT_MIN_TRAFFIC=0` in
the console's Vercel env. Every hour with no creations then reports a drought,
including a healthy quiet one → expect the email → unset. It breaks signup for
nobody.


### The landing: a workspace and no site (AGL-3725)

Every question above is about workspaces. On 2026-10-10/11 (AGL-3724), Google
sign-ups that finished on `auth.aglyn.com` got their workspace and were then
sent to `auth.aglyn.com/<slug>/hosts`, which that host refuses with a 404 by
design (AGL-3090). Each workspace was created, so volume, refusals and drought
all read healthy, and so did the signup canary, which graded "a workspace
exists". Three people were lost over nine hours. The activation sweep found it.

`signupLanding` measures the outcome instead. It reads orgs created between
twelve hours and thirty minutes ago and reds when **two or more have no
site** (`code: signups-stranded`). It does not know or care about the cause:
a dead landing, a broken create-site dialog and a `hosts/create` that 500s
all end with an org and no host.

The numbers come from a backtest on production, 2026-09-11 → 2026-10-11.
That month had 44 orgs, and 38 made a site with a median under a minute and a
slowest of 8.2 minutes, so thirty minutes never counts someone still typing.
Six never made one: the three AGL-3724 orgs, and three on 9/26, 10/6 and 10/8.
The rule fires for exactly one stretch, 10/11 04:00Z–12:00Z. It would have
paged at about 04:20Z, two hours before the third person. One stranded org
alone never fires, because people do sign up and leave.

**Since 2026-10-17 it reads a streak of people, not a count of orgs.** That
day the count rule was red for 85 and then 350 minutes while sign-ups worked,
and UptimeRobot reported Signups down for six hours. One of the two "stranded"
orgs was a person's third workspace, made with a second Google account under
the same name after their first one got a site. The other was an ordinary
drop-off nine hours earlier. Two fixes:

- Orgs are grouped into people by the acquisition record's first-touch stamp
  (the owner's uid when there is none). A person with a site in any of their
  orgs has landed.
- It reds when the **two newest people** in the window, ordered by their
  latest org, **both** have no site. A broken landing strands every new
  sign-up, so the newest ones are all stranded. A drop-off is cleared by the
  next person who makes a site.

Backtest, 2026-09-07 → 2026-10-17 (105 orgs, five-minute steps): the count
rule was red for 1,125 minutes, 435 of them false. The streak rule was red
only on 10/11 (AGL-3724). A streak of three missed AGL-3724 altogether.

**Since 2026-12-31 a landing in a native app counts too (AGL-4349).** The
marker that says an owner reached the console (`landedAtMs`, 2026-10-18) is set
by the web console's activity beat, which the native apps do not send. Two
people in a row signed up in the app and the check went red while sign-ups
worked. For an org that would read as stranded, the route now also reads the
owner's `recentOrgs` and `recents`, which the apps write once a workspace is on
screen. Backtest, 2026-10-18 → 2026-12-31 (268 orgs, five-minute steps): the
old rule was red only for that false red, and the new rule was never red. The
11 workspaces nobody opened anywhere still count as stranded.

**A fifth, `signupWorkspace` (AGL-4021, 2026-10-21), asks whether the
account got a workspace at all.** `signupLanding` grades orgs, so an account
whose door died before `/api/orgs/create` leaves nothing for it to see. On
2026-10-20/21 the phone Google redirect handler was cut off mid-landing, and
three people got a verified account, an acceptance on record and no workspace.
Every check stayed green, and the activation sweep found it a day later.

It reads accounts by `users/{uid}.acquisition.accountCreatedAt`, from
thirty-six hours to thirty minutes ago, and grades only the ones that are
verified and have accepted the Terms. An unverified password account waits
for verification by design (AGL-2590). A Google account bounced from /signin
that never accepted the Terms agreed to nothing (AGL-1497). The streak is
taken **per sign-up door**: it reds (`code: signups-without-workspace`) when
the two newest graded accounts through any one door both have no workspace
(the `users/{uid}/orgs` mirror). The three failures sat among healthy popup
and password sign-ups, so a streak over everyone would have kept resetting.
Phone sign-ups were 12 h and 5 h apart, so twelve hours would never have held
two of them; hence thirty-six. Run over production on 10/21, it reads streak 3
for `signup-google-redirect` and 0–1 for every other door. The three known
accounts are excluded by a graded-since floor (2026-10-21 23:00Z), because
their rescue is a held decision and the door is fixed.

**Since 2026-10-18 it reads whether the owner reached the console, not
whether they made a site.** The streak rule went red at 15:37Z because the two
newest people had no site, and both had simply left. One left nine seconds
after the workspace appeared. The other reached the site list, walked four
steps of the guided start, and stopped. Sign-ups on either side of them made
sites on the same build. No rule over sites alone can tell leaving from a
broken landing, so the landing itself is recorded now:

- `createOrganization` writes `landedAtMs: null`.
- The org shell's activity beat (`/api/orgs/last-activity`), which fires the
  moment the workspace opens, sets it on its first call whatever the 15-minute
  interval says.
- An org is stranded only when it has no site AND `landedAtMs` is still
  `null`, which is exactly what AGL-3724 did. An org without the field predates
  the marker; the check abstains on it and reports it as `unmarkedOrgs`.

The body carries counts only (`strandedOrgs`, `strandedPeople`,
`strandedStreak`, `unmarkedOrgs`, `orgsInWindow`) and the rule (`windowHours`,
`graceMinutes`, `maxStranded`), never an org id, slug or visitor key.

### The blocking function's decisions are DATA now

`beforeSignupCreate` writes the same `rateLimits/signupRefused_{minute}` marker
the rate limiter writes. Two different events share the document and are
counted in **separate fields**, because conflating them would make both numbers
lie:

- a **refusal** increments `refusals`, with its cause (`locked`, or `held` when
  a failed read falls back on an earlier one that found the lever pulled) under
  `byReason`;
- an admission made **blind** — the lock could not be read at all and nothing
  remembered said it was pulled — increments `unreadable`, and never
  `refusals`, because it refused nobody.

Both writes are **awaited** with a 1s budget: a Cloud Function may be frozen
the moment its handler returns, so an unawaited promise is one that may never
land, and a breadcrumb that lands only sometimes feeds an alarm a silently low
count.

`cloud/functions` is outside the nx workspace and cannot import the constants,
so `apps/console/specs/signup-refusal-marker-wiring.spec.ts` compares the two
ends and fails on any divergence.

**`unreadable` is graded at zero tolerance**, separately from the 50/hour
volume threshold, and reports code `signups-lock-unreadable`. It means the
platform answered the signups question **without being able to consult it** —
the lock is unenforceable and Firestore reads are failing on the
account-creation path, which is precisely the read AGL-2581 was. Since that
issue made the gate fail OPEN, this event refuses nobody, which is exactly why
no refusal threshold can see it and why it needs its own rule. A deliberate
`locked` refusal is not that, and pulling the signups lever does not page the
person who pulled it.

### The password door — nothing asserted it before

The endpoints covered backups, billing, crons, the error beacon, rate limits,
server errors and signup volume. **Nothing asserted that an existing customer
can sign in**, which is the property every paying account depends on before any
other. `/api/health/auth-doors` was built (AGL-2586) as the ways in that are
*not* email and password, on the reading that the password door was already
watched — it was not: the check named "signups" measures creation volume.

So `passwordSignIn` joined that endpoint rather than becoming a seventh URL:
same subject, same first responder, and the body's `checks` already says which
door is shut. It asks Identity Platform to sign in an address in a reserved
TLD, through the same public key and the same App Check precondition a real
sign-in goes through. **The refusal is the success** — `EMAIL_NOT_FOUND`, or
the enumeration-protected `INVALID_LOGIN_CREDENTIALS`, proves the endpoint is
reachable, the key is accepted and the password provider is still enabled. It
creates nothing and uses no account.

**What a green does NOT prove**, stated so nobody reads more into it: a
`beforeUserSignedIn` blocking function never runs for an account that does not
exist (none is registered — see `beforeSignupCreate`), and the console's own
session mint, which turns the provider's token into a cookie, is not
exercised. The first is covered by the optional probe below; the second is a
known gap.

#### Setting up the optional probe identity

Configured, the door is also opened for real: the check signs in and asserts a
token comes back, which does exercise the account pool and any blocking
function. It is optional because **the credential belongs in the deployment's
secret store, never in this repository**, exactly as `AGLYN_PROBE_TOKEN` does;
a deployment that has not set one is graded by the anonymous half rather than
reported as an outage. Half a configuration (an address with no password) is
treated as no configuration, because a typo is not an outage.

To set it up — **an account owner action, not a code change**:

1. Create ONE disposable account through the normal signup form, using an
   address you control on a domain you own. Give it **no org, no entitlement
   and no staff claim**: the probe asserts that sign-in works, and an identity
   that owns something turns a monitor into a blast radius.
2. Put the address in `AGLYN_SIGNIN_PROBE_EMAIL` and the password in
   `AGLYN_SIGNIN_PROBE_PASSWORD` on the console Vercel project, marked
   sensitive. Redeploy — they are read at runtime by the health probe only.
3. Confirm `curl -s https://app.aglyn.com/api/health/auth-doors` reports
   `checks.passwordSignIn.ok` true with an `asserts` line naming the probe
   identity's end-to-end sign-in.
4. Rotate it on the `docs/SECRET_ROTATION.md` cadence like any other
   credential. If it is ever disabled or deleted, the door reds with
   `probe-signin-failed` — which is correct, and is the signal to unset both
   variables rather than to ignore the endpoint.

## Still missing

Tracked in **AGL-1148**:

- ~~An external uptime monitor with real alerting.~~ Exists as of 2026-08-13 —
  see "Production monitoring and alerting" above. The GitHub probe stays as a
  second, independent vantage point.
- **Stored samples** now accrue in Cloud Monitoring automatically; the
  availability figure can be read from the uptime dashboards once a quarter of
  history exists.
- ~~An incident-response and comms process.~~ Written as
  [`docs/INCIDENT_RESPONSE.md`](INCIDENT_RESPONSE.md) — severity levels tied to
  the checks in the table above, who is on point (one person, no rotation), and the
  comms rules. What is still missing from it is the **status page's
  incident-post mechanism**: the page shows live health only, so incident comms
  today are email to affected customers. That file specifies the cheapest
  honest version and why it works (`aglyn-docs` is a separate Vercel project,
  so a push updates the status page while the console is down).
- The uptime percentage itself, plus SLA credit terms — the commercial half,
  and the part that must not be guessed. Four options with their tradeoffs are
  laid out in [`docs/INCIDENT_RESPONSE.md`](INCIDENT_RESPONSE.md) §"The SLA
  decision"; the number remains AGL-1148 and remains the account owner's. The constraint
  worth carrying back here: the alert path's worst case is ~8 minutes (2 min
  probe memo + 5 min UptimeRobot period + ~1 min confirmation, AGL-2947), so
  **nothing shorter is reliably visible**, against a 43-minute monthly budget at
  99.9%.

A data breach is a different process with a statutory clock — see
[`docs/BREACH_NOTIFICATION.md`](BREACH_NOTIFICATION.md), whose §0 is built on
the honest-gaps list above.
