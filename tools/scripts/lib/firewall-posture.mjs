/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Declares the expected Vercel WAF posture of every project, and evaluates a
// live firewall config against it (AGL-2483).
//
// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  THE TRAP THIS EXISTS FOR: `PUT` SILENTLY DELETES MANAGED RULES
// ═══════════════════════════════════════════════════════════════════════════
//
// On 2026-08-21, adding one custom rule to `aglyn-tenant` with
//
//     PUT /v1/security/firewall/config?projectId=<p>&teamId=<t>
//
// returned **HTTP 200**, inserted the rule exactly as asked — and turned OFF
// managed bot protection for the whole project. Every tenant site went
// unchallenged and nothing said so.
//
// The mechanism is a two-step foot-gun:
//
//   1. `PUT` is a WHOLE-DOCUMENT replace. Whatever key you omit is deleted.
//   2. You are FORCED to omit `managedRules`. Sending it back verbatim — even
//      byte-identical to what the API just returned — is rejected with
//      `"managedRules.bot_protection should NOT be valid"`. So the obvious
//      read-modify-write loop cannot work: the API refuses the only body that
//      would have preserved the setting, and then treats the absence you were
//      forced into as an instruction to delete.
//
// The result reads as success in every way a human checks it. The rule is
// there. The status is 200. The response body looks right. Only a read-back of
// `managedRules` shows the damage.
//
// ✅ THE SAFE WRITE — always `PATCH`, one operation at a time:
//
//     PATCH /v1/security/firewall/config?projectId=<p>&teamId=<t>
//     { "action": "managedRules.update", "id": "bot_protection",
//       "value": { "active": true, "action": "challenge" } }
//
// `id` is REQUIRED. Omitting it fails with ``Invalid request: `action` should
// be equal to constant`` — an error about the BODY SHAPE that reads like a
// complaint about the `action` string, and sends you off rewriting a value
// that was correct all along. Custom rules use the same PATCH surface
// (`rules.insert` / `rules.update` / `rules.remove`), so there is never a
// reason to reach for PUT.
//
// ⛔ Do not "simplify" any tooling here into a PUT. The 200 is the danger.
//
// ## That same error message ALSO means "your `value` carries read-only fields"
//
// `value` takes the EDITABLE fields only — `name`, `description`, `active`,
// `conditionGroup`, `action`. The obvious move when editing an existing rule
// is to read it and spread it (`{ ...rule, conditionGroup: next }`), and the
// live object carries `id`, `valid` and `validationErrors` alongside those.
// The schema rejects the extras with the identical ``Invalid request:
// `action` should be equal to constant`` — no mention of which field is
// unwanted. Measured 2026-08-27, removing a stale bypass group.
//
// ## That same error message also means "your description is too long"
//
// `value.description` is capped at **256 characters**, and exceeding it
// produces the identical ``Invalid request: `action` should be equal to
// constant`` — no mention of `description`, no mention of a length. Measured
// 2026-08-23: 250 chars validates, 260 does not. This is very likely why
// `rules.insert` was written off as "also failed this way" when the console
// rules first went in, and why a PUT was reached for instead. `rules.insert`
// works fine; the description was just too long.
//
// ## Validating a rule body WITHOUT writing anything
//
// Send it as `rules.update` against an id that does not exist. The schema is
// checked BEFORE the lookup, so:
//
//   HTTP 404 "Rule not found: …"                      → the shape is VALID
//   HTTP 400 "`action` should be equal to constant"   → the shape is INVALID
//
// That gives a dry run against the real validator with no chance of leaving a
// half-built rule behind — which beats inserting a probe rule and deleting it,
// because the delete can fail.
//
// ═══════════════════════════════════════════════════════════════════════════
//
// ## Why a bypass rule needs its SCOPE asserted, not just its presence
//
// A bypass rule is a hole punched through bot protection. "The rule is still
// there" is not the safety property — "the rule is still NARROW" is. The
// plugin job runner rule is the sharp case: it is scoped to the path
// `/api/plugins/run-jobs` AND the presence of the `x-plugin-jobs-secret`
// header. Drop the header condition and it decays to path-only, which leaves
// an unauthenticated job-runner endpoint reachable by anything on the
// internet — while still passing any check that merely counts rules by name.
//
// `conditionGroup` entries are OR'd against each other. So a rule can be
// re-opened WITHOUT touching the existing group, simply by appending a second,
// looser group. That is why `evaluateRule` below requires EVERY group to carry
// EVERY required condition, rather than looking for one group that matches.
//
// ## Scope has a twin, and it was missing until 2026-09-03: COVERAGE
//
// Scope answers "is this hole still narrow". It cannot answer "is this hole
// still THERE", because both of the mechanisms that let one rule serve several
// paths — `valueAnyOf` and `alsoRequiresGroups` — describe what a live group is
// ALLOWED to be, and an allowance is satisfied vacuously by a group that does
// not exist. Delete the `/robots.txt` group from the crawler rule and every
// surviving group still carries a path on the allowlist: green, with crawlers
// challenged.
//
// AGL-2520 is the case that found it. `/sitemap.xml` became an index naming
// children at `/sitemaps/{section}/{page}.xml`, the table declared the prefix
// group those children need, and the checker went on reporting a match against
// a live rule that did not have it — because the declaration only ever said
// "a group of this shape is acceptable". The feature would have shipped with
// every child sitemap answering Googlebot a 429, with the repo green and the
// daily drift job green.
//
// So `evaluateRule` asserts BOTH directions:
//
//   scope     every live group carries every required condition
//             → a rule cannot be widened by appending a looser group
//   coverage  every declared path and every declared alternate group shape has
//             SOME live group carrying it
//             → a rule cannot be narrowed, or shipped un-widened, in silence
//
// Anything the table declares must exist. That is the whole rule, and it is
// why `alsoRequiresGroups` is not named `alsoAllows`.
//
// ## Secrets
//
// The probe rule matches on a shared-secret header VALUE, and that value is
// returned in the config. It is never asserted literally and never printed:
// the expectation is `valueNonEmpty`, and `describeCondition` redacts. This
// repository is public and Actions logs on a public repo are world-readable.
//
// ## Rate-limit rules: their POSITION is asserted, not only their shape
//
// A bypass ends custom-rule evaluation. Vercel's own wording: a request that
// matches a custom bypass "is allowed through any custom or managed rules". So
// a rate-limit rule that shares a path with a bypass counts NOTHING unless it
// sits ahead of that bypass in the rule list. `rules.insert` appends, so a
// freshly inserted rule reads back present, active and valid, and is inert
// until it is moved. `evaluateRateLimitRule` therefore asserts where the rule
// sits as well as its window, limit, key and what it does past the limit.
//
// A rate-limit rule that a request is UNDER, or one that only logs past its
// limit, lets evaluation continue, so the bypass behind it still lifts the bot
// challenge. That is how the two coexist on `/api/media/cdn` (AGL-2812). The
// move is `PATCH rules.priority` with the rule's id and a 0-based index; it
// shifts the rules below by one and reorders nothing else.
//
// ⛔ And the same ordering makes a past-the-limit `log` INVISIBLE. Vercel
// reports a log "if no other rule matches and acts on the request", and the
// bypass behind it always acts, so the request is reported as a bypass and the
// log is dropped. MEASURED 2026-10-01 on the tenant: 1,650 and then 3,300
// requests in one minute from one address against a 1,500 limit in log mode
// appeared nowhere as logged, neither in the request logs (`wafAction:
// bypass`, the asset bypass's rule id) nor in the dashboard's Logged count. A
// temporary ENFORCING probe in the same position, scoped to one nonexistent
// path and one test User-Agent with a limit of 10, passed requests 1 to 10 and
// answered 11 to 30 with `429` and `x-vercel-mitigated: deny`, and was
// removed. So the rule counts, and enforces where it sits; only its log is
// unobservable. Judge false positives for a rule like this from per-address
// request totals on its path, never from an empty Logged count.

/** Vercel team scope — the same constant `verify-production-aliases.mjs` uses. */
export const TEAM_SCOPE = 'team_JFfQodGE8VhCAZM6usYTu54M'

/** Managed rule id for Vercel's Bot Protection ruleset. */
export const BOT_PROTECTION = 'bot_protection'

/**
 * The two shared-secret bypass conditions, named once so the tenant and docs
 * entries below cannot drift apart by transcription.
 */
const PROBE_HEADER_CONDITION = Object.freeze({
  type: 'header',
  op: 'eq',
  key: 'x-aglyn-probe',
  // Never the literal token. Asserting non-emptiness catches the rule being
  // blanked without putting the secret in a public repo. See "Secrets" above.
  valueNonEmpty: true,
})

const PROBE_BYPASS_RULE = Object.freeze({
  name: 'CI and uptime probe bypass',
  why: 'uptime-probe.yml would report a false outage on every run without it',
  conditions: [PROBE_HEADER_CONDITION],
})

/**
 * Bring my site's crawler through our OWN edge (AGL-4085).
 *
 * ## The finding
 *
 * The import of aglyn.com on 2026-10-20 read 10 of its 121 pages: `/contact`
 * and nine `/legal/*` pages, exactly the paths the store-review bypass below
 * admits. Every other page, the home page included, answered AglynBot with
 * `429` and `x-vercel-mitigated: challenge`. So no site this project serves
 * could be brought in, and the person was told to "allow AglynBot" in a
 * firewall that is ours.
 *
 * ## Why a secret AND the user agent, in ONE group
 *
 * The two conditions sit in the same group, so both must hold. A request with
 * the AglynBot user agent alone is challenged, which keeps the user agent
 * from being a key anyone can copy (the AI agent rule below shows what a
 * user-agent-only rule admits). A request with the secret but another user
 * agent is challenged too, so a leaked secret is not a general pass. The
 * scope check below holds every live group to both, so an appended
 * header-only or user-agent-only group is a finding.
 *
 * ## Who holds the secret
 *
 * `SITE_IMPORT_EDGE_TOKEN` on the console, where the crawl runs. The crawler
 * sends it only to a hostname this platform serves, decided from our host
 * records and the hosting platform's live view of the name
 * (`libs/plugins/ai/src/lib/site-import/site-import-edge.ts`,
 * `isPlatformServedDomain`), and never on a redirect hop to another host. It
 * is not the probe token: that one is scoped to our scripts.
 *
 * ## What it lifts
 *
 * The bot challenge, and nothing else: every route still does its own auth,
 * lockdown still answers, and the media CDN's rate limit sits ahead of this
 * rule (`follows`, asserted), so an AglynBot request to `/api/media/cdn` is
 * counted like any other. The value is asserted as at least 32 characters,
 * never literally. Rotation is the console's env and this rule's value,
 * changed together.
 */
const SITE_IMPORT_BYPASS_RULE = Object.freeze({
  name: 'Site import crawler bypass',
  why: "Bring my site's crawler, AglynBot, was answered with a challenge on every page of every site this project serves except the store-review paths, so an import of an Aglyn-hosted site read 10 of 121 pages and no home page",
  conditions: Object.freeze([
    Object.freeze({
      type: 'header',
      op: 'eq',
      key: 'x-aglyn-import',
      // Never the literal secret, as for the probe rule. The length floor
      // catches a value typed by hand into the dashboard, not only a blank.
      valueNonEmpty: true,
      valueMinLength: 32,
    }),
    Object.freeze({ type: 'user_agent', op: 're', value: '^AglynBot/' }),
  ]),
  follows: 'Media CDN per-IP rate limit',
})

/**
 * The link-preview crawler allowlist, named once so the tenant and docs
 * entries cannot drift apart by transcription.
 *
 * A User-Agent match is the WEAKEST condition in this table, and it is here
 * because the strong ones are unavailable: `bot_category` and `bot_name`,
 * which Vercel verifies by reverse DNS rather than by a spoofable string,
 * both answer `401 This feature requires an Advanced Project` on our plan.
 *
 * What that costs is bounded. The rule bypasses the bot challenge and nothing
 * else, and everything it admits is public HTML that anyone may already fetch
 * by solving a challenge in a headless browser. The exposure is function
 * invocations, not confidentiality — so the proportionate control if it is
 * ever abused is a rate limit on this User-Agent set, not a deny.
 */
/**
 * The AI agent allowlist (AGL-2716).
 *
 * ## The finding
 *
 * An agent-readiness audit of `aglyn.com` on 2026-09-09 failed both of its
 * ESSENTIAL reachability checks: GPTBot, ClaudeBot, ChatGPT-User,
 * PerplexityBot, Google-Extended and the auditor's own `ora-agent` were all
 * answered with a Vercel challenge. Re-measured the same day with an ordinary
 * desktop Chrome User-Agent: `HTTP/2 429`, `x-vercel-mitigated: challenge`. So
 * this is not an agent-specific refusal — the page challenge answers everyone
 * — but the consequence lands almost entirely on agents, because a browser
 * solves the challenge and a fetch tool cannot.
 *
 * The audit's own wording is worth keeping straight: a challenge is an
 * identity check that a VERIFIED crawler passes, so it did not prove these
 * agents are blocked. It proved that the unverified ones are, and that is most
 * of them.
 *
 * ## Why a User-Agent match, which is the weakest condition in this table
 *
 * The same reason the social crawler rule beside it uses one: `bot_category`
 * and `bot_name`, which Vercel verifies by reverse DNS rather than by a
 * spoofable string, both answer `401 This feature requires an Advanced
 * Project` on our plan.
 *
 * ## What it costs, stated plainly
 *
 * Anyone can send `User-Agent: ClaudeBot`. What they gain by doing so is a
 * bypass of the bot CHALLENGE and nothing else — no auth is lifted, no
 * endpoint is opened, and everything reachable through it is public HTML that
 * the same person could already fetch by solving a challenge in a headless
 * browser. The exposure is function invocations, not confidentiality.
 *
 * If that is ever abused, the proportionate control is a rate limit on this
 * User-Agent set — not a deny, and not a narrowing that would put us back to
 * being unreadable.
 *
 * ## Why the trainers are admitted too, and not only the live fetchers
 *
 * The fetchers (`ChatGPT-User`, `Claude-User`, `Perplexity-User`) act for a
 * person asking about the site right now; refusing one only means that person
 * gets an answer written without our words in it. The trainers and indexers
 * (`GPTBot`, `ClaudeBot`, `Google-Extended`, …) read for a corpus, and being
 * absent from the corpus means being absent from the answers. Both are
 * admitted, and `robots.txt` says so in `AI_AGENT_USER_AGENTS` — the two MUST
 * stay in step, because a site that names ClaudeBot in `robots.txt` and
 * challenges it at the edge has published an invitation it does not honor.
 *
 * A per-site opt-out already exists and is the right lever for a customer who
 * disagrees: `seo.discourageSearchEngines` turns `robots.txt` into
 * `Disallow: /` and withholds `/llms.txt` and `/openapi.json` outright.
 */
const AI_AGENT_BYPASS_RULE = Object.freeze({
  name: 'AI agent bypass',
  why: 'an agent-readiness audit failed both essential reachability checks: every AI agent User-Agent it tried was answered with a challenge no fetch tool can solve',
  conditions: Object.freeze([
    Object.freeze({
      type: 'user_agent',
      op: 're',
      // Kept in step with `AI_AGENT_USER_AGENTS` in
      // `libs/aglyn/src/lib/app-utils/search-indexing.ts`, which is what
      // `robots.txt` publishes. `check:agent-readiness` fails when the two
      // disagree, so this is asserted rather than remembered.
      value:
        'GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|Google-Extended|PerplexityBot|Perplexity-User|Applebot-Extended|meta-externalagent|Amazonbot|Bytespider|CCBot|cohere-ai|DeepSeekBot|Diffbot|MistralAI-User|Omgilibot|Timpibot|YouBot|ora-agent|aglyn-cli',
    }),
  ]),
})

const SOCIAL_CRAWLER_BYPASS_RULE = Object.freeze({
  name: 'Social preview crawler bypass',
  why: 'a link-preview crawler cannot solve a JavaScript challenge, so a 429 checkpoint means it never reads og:image and every shared link renders bare',
  conditions: Object.freeze([
    Object.freeze({
      type: 'user_agent',
      op: 're',
      value:
        'facebookexternalhit|Facebot|Twitterbot|LinkedInBot|Slackbot|WhatsApp|TelegramBot|Discordbot|Pinterest|redditbot|SkypeUriPreview|Applebot|Embedly|Iframely|Cardyb|Mastodon|GoogleImageProxy',
    }),
  ]),
})

/**
 * Let website technology detectors read the platform fingerprint (AGL-2096).
 *
 * ## The finding
 *
 * Every published, non-white-label page carries `<meta name="generator"
 * content="Aglyn">` and the middleware's `x-powered-by: Aglyn` (AGL-2088).
 * Measured 2026-12-08, a server-side fetch of any tenant page with
 * WappalyzerBot's, BuiltWith's or a desktop Chrome User-Agent was answered
 * `429` + `x-vercel-mitigated: challenge`, and the challenge page carries
 * neither signal. So a detector that adds an Aglyn rule would match no site
 * in its own scans, and the submission would be pointless.
 *
 * ## The agents, from each vendor's own page
 *
 * - `WappalyzerBot/1.0 (+https://www.wappalyzer.com/)`, wappalyzer.com/crawler,
 *   used for both the dataset crawl and on-demand lookups.
 * - `BuiltWith/1.x; …`, builtwith.com/biup (the older `BW/1.x` form is
 *   retired there and left out: two letters are too easy to collide with).
 * - `NetcraftSurveyAgent/1.0` and the older `Netcraft Web Server Survey`.
 *
 * W3Techs publishes no User-Agent, so it is not named; it is added when its
 * requests are seen in the logs, never guessed. HTTP Archive drives a real
 * Chrome through WebPageTest, which is not a User-Agent case.
 *
 * ## What it costs
 *
 * The same bounded cost as the social and AI agent rules beside it: a
 * User-Agent anyone can send lifts the bot CHALLENGE and nothing else, on
 * public HTML. `bot_name` would verify these by signature, and answers 401 on
 * our plan. It sits behind the media CDN's rate limit (`follows`, asserted),
 * so a detector's image requests are counted like anyone's.
 */
const TECH_DETECTOR_BYPASS_RULE = Object.freeze({
  name: 'Technology detector bypass',
  why: "Wappalyzer's, BuiltWith's and Netcraft's crawlers were answered with a challenge on every tenant page, so none of them could read the generator tag or x-powered-by header that identify an Aglyn site",
  conditions: Object.freeze([
    Object.freeze({
      type: 'user_agent',
      op: 're',
      value: 'WappalyzerBot/|BuiltWith/|NetcraftSurveyAgent/|Netcraft Web Server Survey',
    }),
  ]),
  follows: 'Media CDN per-IP rate limit',
})

/**
 * The media CDN's edge rate limit (AGL-2812), named once so the tenant and
 * console entries cannot drift apart by transcription. Both projects mount the
 * same `serveMediaCdn`, and the per-caller limit inside it keeps one counter
 * across both mounts.
 *
 * ## Why it exists
 *
 * `/api/media/cdn` is anonymous public delivery, and it skips the bot
 * challenge on purpose: link-preview crawlers and Gmail's image proxy cannot
 * solve one ("Public asset delivery bypass", which stays). The per-caller
 * limit in `media-cdn-rate-limit.ts` bounds what one address is SERVED, but it
 * runs inside the function, so every refusal is still an invocation plus a
 * Firestore transaction, and a cache-busted flood is nothing but misses. This
 * rule counts at the edge, before any function runs.
 *
 * ## Where it sits
 *
 * Directly ahead of the bypass, which it must precede: a matched bypass skips
 * every later custom rule (see the header). Under the limit, and in log mode
 * past it, evaluation continues into the bypass, so the challenge stays lifted
 * for every caller the limit admits.
 *
 * It counts EVERY request on the path, the edge's own hits and 304s included,
 * because the firewall runs in front of the cache. That is a wider count than
 * the function's, which sees only misses, so the number is set against the
 * full request stream, not against the function's ceilings.
 *
 * ## The number: 1,500 a minute per address, from measured traffic
 *
 * Measured 2026-10-01 from production request logs and a real browser, every
 * request on the path, edge hits and 304s included:
 *
 * | measured | requests a minute |
 * | -- | --: |
 * | the heaviest public page (61 images, all `srcset`), scrolled end to end | 58, 56 of them inside 10 s |
 * | the same page, every one of its four widths fetched for every image | 244, a bound no real visitor reaches |
 * | the tenant mount, busiest minute, EVERY caller together, 7 days (4,991 requests) | 66 |
 * | the tenant mount, busiest single client (GPTBot, from one network) | 53 |
 * | the console mount, busiest minute, every caller together, 23 hours | 7 |
 * | the busiest minute on 2026-09-11, whole route (AGL-2812's first pass) | 236 |
 * | one ranged asset, one client | 5 |
 *
 * 1,500 is 25 times the heavy page, more than six times both the all-widths
 * bound and the busiest minute either mount has ever been measured serving to
 * every caller together, and above the 780 a minute the function will serve
 * one address (600 images and 180 other files), so the edge never refuses a
 * caller the function would still have served. A video is no burst here: the
 * route answers a player's `bytes=0-` with the whole file, so a play is one
 * request and each seek one more. No film is served from this path today; the
 * one public film plays from Wistia, and tenant video uploads are paused
 * (AGL-2830).
 *
 * Vercel counts per address, per region. The function's limit behind it folds
 * an IPv6 address to its /64; Vercel does not document whether its `ip` key
 * does, so a caller rotating addresses inside one /64 is the function's to
 * bound, not this rule's.
 *
 * ## Logged first, enforcing since 2026-10-01; never `challenge` or `deny`
 *
 * `exceeded: 'log'` refuses nobody. It also records nobody: the bypass behind
 * it acts on every request, which drops the log (see the header). So the log
 * window is judged from per-address request totals on the path, and an
 * address can only have crossed 1,500 in some minute if it sent at least
 * 1,500 in the whole window. The enforcing value is `'rate_limit'`, a 429 a
 * client can back off from: a `PATCH rules.update` on the live rule that
 * changes only `rateLimit.action`, with this field changed to match in the
 * same change. That switch was made on 2026-10-01, after a window in which no
 * address but the burst test's reached 1,500 requests in a whole day on either
 * project. `challenge` and `deny` are wrong for this path in either mode,
 * because the callers it serves without a browser can answer neither.
 */
const MEDIA_CDN_RATE_LIMIT_RULE = Object.freeze({
  name: 'Media CDN per-IP rate limit',
  why: 'the media CDN skips the bot challenge for crawlers and mail image proxies, and without an edge limit one address flooding it is a function invocation per request',
  conditions: Object.freeze([
    Object.freeze({ type: 'path', op: 'pre', value: '/api/media/cdn' }),
  ]),
  rateLimit: Object.freeze({
    algo: 'fixed_window',
    window: 60,
    limit: 1500,
    keys: Object.freeze(['ip']),
  }),
  exceeded: 'rate_limit',
  precedes: 'Public asset delivery bypass',
})

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EXPECTED POSTURE — the whole declaration. Adding a project or a bypass rule
 * is an edit to THIS TABLE, never to the logic below.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * `expect` is exactly one of:
 *
 *   'protected'    firewallEnabled, bot_protection = {active, challenge}, and
 *                  precisely the declared bypass rules — each still scoped,
 *                  and behind the rate-limit rule it `follows`, if it names
 *                  one. Optional `rateLimitRules`: each present with its
 *                  declared window, limit, key and past-the-limit action,
 *                  still scoped, and ahead of the bypass it `precedes`.
 *   'unprotected'  a KNOWN GAP. Requires a `gap` rationale. Still asserted:
 *                  the run fails if the project QUIETLY GAINS protection, so
 *                  the table can never silently describe a fiction. Reported
 *                  as a loud warning on every run, and failed outright under
 *                  `--strict`.
 *
 * There is deliberately no third "don't look at it" mode. A project absent
 * from this table is a project nobody is watching.
 */
export const EXPECTED_POSTURE = Object.freeze([
  Object.freeze({
    project: 'aglyn-tenant',
    label: 'tenant',
    expect: 'protected',
    serves: 'every customer site on *.aglyn.app and their custom domains',
    bypassRules: Object.freeze([
      PROBE_BYPASS_RULE,
      Object.freeze({
        name: 'Plugin job runner bypass',
        why: 'the every-minute pluginJobsBeat was answered with a 429 checkpoint, so no beat was written and cron health read job-silent',
        // BOTH conditions are load-bearing. Path-only would leave the job
        // runner open to the internet; header-only would bypass the challenge
        // site-wide for anyone who guessed the header name.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'eq', value: '/api/plugins/run-jobs' }),
          Object.freeze({ type: 'header', op: 'ex', key: 'x-plugin-jobs-secret' }),
        ]),
      }),
      Object.freeze({
        name: 'Health endpoint bypass',
        why: 'four GCP uptime checks read 0% for three days — the challenge answered them with a 429 checkpoint and they cannot be given a bypass header',
        // ADDED 2026-08-23 (AGL-2486). `tenant-health` and `beacon-heartbeat
        // tenant` had been at 0% since 2026-08-21, alongside `marketing-home`
        // and `customer-site`, all four on this project and all four answering
        // 429 Vercel Security Checkpoint.
        //
        // WHY A PATH BYPASS IS THE RIGHT SHAPE HERE, where it would be wrong
        // for the job runner above: `/api/health` and `/api/health/*` are
        // PUBLIC by design, take no auth, read no session, and answer codes
        // rather than messages. There is nothing behind them for a challenge
        // to protect, and challenging them broke the only thing watching the
        // tenant. Contrast the job runner, which is a privileged endpoint and
        // therefore carries a header condition as well — a path-only rule
        // there would leave it open to the internet.
        //
        // Unlike the probe-header bypass, this needs no shared secret and so
        // fixes the endpoints for ANY monitor chosen later, not just GCP's.
        // `pre` rather than `eq` because the tenant serves two of them:
        // `/api/health` and `/api/health/error-beacon` (the beacon heartbeat).
        //
        // MEASURED on 2026-08-23, anonymous `Monitor/1.0`, both halves:
        //   /api/health               200   (challenge bypassed)
        //   /api/health/error-beacon  200   (challenge bypassed)
        //   /                         429   (the page challenge still stands)
        //
        // SCOPE NOTE: `pre` is a prefix, so this rule is exactly as narrow as
        // the `/api/health` namespace is kept. Every route under it must stay
        // public and secrets-free; a privileged route added there would be
        // unchallenged on the day it shipped. `apps/tenant/app/api/` has no
        // other segment beginning `health`, so nothing outside that directory
        // is reachable through this rule today.
        //
        // This does NOT fix `marketing-home` or `customer-site`. Those probe
        // real pages, and the page challenge is doing real work; they need
        // Google's checker IPs allowlisted instead. See docs/UPTIME_AND_SLA.md.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/health' }),
        ]),
      }),
      Object.freeze({
        name: 'Email link bypass',
        why: 'RFC 8058 one-click unsubscribe is a mailbox-provider POST with no browser, so a challenge makes a legally required opt-out structurally impossible to complete',
        // ADDED 2026-08-31 (AGL-2408). Every link in the footer of every
        // campaign, and the `List-Unsubscribe` URL in its headers, points at
        // this host and was answering 429 Vercel Security Checkpoint.
        //
        // WHY THIS IS NOT MERELY A BROKEN LINK. `campaign-send.ts` sets
        // `List-Unsubscribe-Post: List-Unsubscribe=One-Click` alongside
        // `List-Unsubscribe`, and Gmail and Yahoo honor that pair by POSTing
        // to the URL from their own servers — no browser, no JavaScript, no
        // cookie jar. A challenge is a JavaScript proof of work, so such a
        // caller cannot pass it in principle rather than by misconfiguration.
        // The consequence is not a degraded experience: the opt-out mechanism
        // that CAN-SPAM and the GDPR require, and that both providers require
        // of a bulk sender, cannot be completed by anyone.
        //
        // WHY PATH-ONLY IS CORRECT HERE, where the job runner above carries a
        // header condition as well: a shared-secret condition is not merely
        // inconvenient, it is unavailable. The callers are Gmail's servers and
        // the recipient's own mail client, neither of which we configure and
        // neither of which will ever send a header we invent. The
        // authorization these routes actually rely on is already IN THE URL —
        // `openSignedLink` in `libs/plugins/email/src/lib/server.ts` refuses
        // any request whose `sig` is not an HMAC of the parameters under
        // `EMAIL_UNSUBSCRIBE_SECRET`, so a caller who cannot forge the
        // signature reaches a 403 and changes nothing. Bypassing the bot
        // challenge removes a proof-of-work the real callers cannot perform;
        // it does not remove the check that decides who may act.
        //
        // Writes still need a POST. All four handlers render a page on GET and
        // act only on POST, so a link prescanner following any of them changes
        // nothing — that property lives in the handlers and is not weakened by
        // anything here.
        //
        // EXACT PATHS, NOT A `pre` PREFIX, and this is the part to preserve.
        // `/api/email` is a SHARED namespace, not this plugin's private one:
        // `email/events` (the Resend webhook), `email/list-import-screening`,
        // `email/list-members-add` and `email/suppression-*` all live under it
        // too. Today they register on `consoleApi` and so are not served by
        // this project at all — but they are one `plugins.config.json` edit
        // away from being, and a prefix rule here would silently unchallenge
        // whichever of them moved, on the day it moved. The four below are the
        // complete set that `registerEmailApi` serves on the tenant, and each
        // is a link we mail to a person.
        //
        // MEASURED on 2026-08-31, anonymous curl, deliberately invalid `sig`:
        //   GET  /api/email/preferences  403 "Invalid preferences link"
        //   POST /api/email/unsubscribe  403 "Invalid unsubscribe link"
        //   GET  /                       429 (the page challenge still stands)
        // A 403 from our own handler rather than a checkpoint page is the
        // proof: the request reached the app, and the HMAC refused it there.
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 'eq',
            valueAnyOf: Object.freeze([
              '/api/email/unsubscribe',
              '/api/email/preferences',
              '/api/email/resubscribe',
              '/api/email/confirm',
            ]),
          }),
        ]),
      }),
      Object.freeze({
        name: 'Publish revalidate bypass',
        why: 'the publish path revalidates through this endpoint, and a challenge left published changes serving stale until the cache expired on its own',
        // BOTH conditions are load-bearing, for the same reason as the job
        // runner above: path-only would leave cache invalidation open to the
        // internet, and header-only would unchallenge the site for anyone who
        // guessed the header name.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'eq', value: '/api/revalidate' }),
          Object.freeze({ type: 'header', op: 'ex', key: 'x-revalidate-secret' }),
        ]),
      }),
      Object.freeze({
        name: 'Public asset delivery bypass',
        why: 'the media CDN serves og:image and every image in every campaign email, and a challenge made both unfetchable by the only clients that request them',
        // ADDED 2026-09-01. The og:image on aglyn.com answered 429 to every
        // link-preview crawler and to Gmail's image proxy, so a shared link
        // rendered with no card and a mailed image rendered broken.
        //
        // WHY PATH-ONLY IS CORRECT HERE, where the job runner carries a header
        // condition as well: `/api/media/cdn` is ANONYMOUS PUBLIC DELIVERY by
        // design — the route is annotated `lockdown-423: exempt` precisely
        // because there is no caller identity to verdict. The callers are
        // crawlers, mailbox image proxies and visitors' browsers, none of
        // which we configure and none of which will send a header we invent.
        //
        // What the bypass does NOT remove: `serveMediaCdn` enforces lockdown
        // itself since AGL-1520, answering a neutral 410 for security and
        // manual locks. This removes a proof-of-work the real callers cannot
        // perform; it does not remove the check that decides what is served.
        //
        // `pre` is a prefix, so this rule is exactly as narrow as the
        // `/api/media/cdn` namespace is kept — every route under it must stay
        // public and secrets-free.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/media/cdn' }),
        ]),
      }),
      Object.freeze({
        name: 'Quote proof image bypass',
        why: 'the quote email shows each proof inline from this route, and a challenge left it broken for every mailbox image proxy that cannot solve one',
        // ADDED 2026-10-29 (AGL-4097). The quote email (`quote-sent`) puts up
        // to three proof images inline, each loaded from
        // `/api/commerce/quote-proof` on the business's own site. Mail clients
        // fetch those from their own image proxies, with no browser and no
        // cookie jar. MEASURED 10/29 on import-check-1020.aglyn.app: Gmail's
        // proxy user agent reached the app (404 for a made-up quote), while
        // Yahoo's proxy and a plain fetcher were answered 429
        // `x-vercel-mitigated: challenge`, the same as every other
        // `/api/commerce/*` path. A challenged proxy shows the image broken.
        //
        // WHY PATH-ONLY IS CORRECT HERE, as for the asset delivery rule above:
        // the callers are mailbox proxies we do not configure. The
        // authorization lives IN THE URL: `handleQuoteProof`
        // (`libs/plugins/commerce/src/lib/server/quote-proofs.ts`) answers a
        // wrong or forged `t` exactly like a missing quote, rate-limits per
        // address before it checks the token, answers only GET, and serves
        // only a proof on the quote's CURRENT revision. Bypassing the
        // challenge removes a proof of work the real callers cannot perform;
        // it does not remove the check that decides what is served.
        //
        // EXACT PATH, NOT A PREFIX. The rest of `/api/commerce/*` (checkout,
        // cart, quote-pay, quote-respond, quote-upload) stays challenged.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'eq', value: '/api/commerce/quote-proof' }),
        ]),
      }),
      Object.freeze({
        name: 'Crawler metadata bypass',
        why: 'robots.txt and sitemap.xml answered 429, so the exclusions and the URL set a crawler is meant to read were both unreachable',
        // EXACT PATHS, NOT A PREFIX. `/api/manifest` and `/api/collections-rss`
        // are the two API routes the middleware rewrites the public
        // `/manifest.webmanifest` and feed paths onto; naming them exactly
        // keeps the neighboring `/api/*` namespace challenged.
        //
        // All five are public, read-only and secrets-free, and every client
        // that fetches them — a search crawler, a feed reader, an install
        // prompt — is by definition not a browser that can solve a challenge.
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 'eq',
            valueAnyOf: Object.freeze([
              '/robots.txt',
              '/sitemap.xml',
              '/manifest.webmanifest',
              '/api/manifest',
              '/api/collections-rss',
              // Agent discovery (AGL-2716). Same class as the five above:
              // public, read-only, secrets-free, and fetched by clients that
              // are by definition not browsers able to solve a challenge.
              //
              // These two are named here — rather than left to the AI agent
              // User-Agent rule — because they are what an UNNAMED agent
              // reads first. A tool with a User-Agent nobody has heard of
              // still gets to learn what the site is and what it serves, and
              // both files are a few kilobytes off a five-minute cache.
              '/llms.txt',
              '/openapi.json',
              '/api/llms',
              '/api/openapi',
              // The API catalog, RFC 9727 (AGL-2750). Same class again, and
              // the same two spellings: a WAF matches the path the CLIENT
              // asked for, so the public path is what does the work and the
              // rewrite target is named beside it for a direct call.
              '/.well-known/api-catalog',
              '/api/api-catalog',
              // The origin's tab icon (AGL-4225). Favicon services (Google's
              // among them) and connector directories fetch it from a
              // non-browser stack; challenged, they kept a stale copy forever.
              // `/favicon.ico` answers a 302 to the site's own icon on the
              // media CDN (already admitted above) or, for a site with none,
              // to the static fallback, so the fallback is named beside it.
              // Both are public and edge-cached. Measured as a stranger:
              // 429 before, 200 after; `/favicon.icox`, `/` and the other
              // `/_static` files still 429.
              '/favicon.ico',
              '/_static/favicon.ico',
            ]),
          }),
        ]),
        // The child sitemaps `/sitemap.xml` names (AGL-2520). A prefix rather
        // than an exact path because there is one per section and one per
        // content collection, so the set is a function of the customer's own
        // data and cannot be enumerated here.
        //
        // Its own group, not a sixth entry above, because the two conditions
        // are different ops — `eq` on a fixed list and `pre` on a namespace —
        // and the checker requires every declared condition of a group to hold
        // for that group. This is the same "one hole, two mouths" shape the
        // console's machine-traffic bypass has.
        //
        // Declaring it here REQUIRES it live (AGL-2520). It was an allowance
        // for the few hours between the code landing and the PATCH, and in
        // exactly those hours the checker reported a match against a rule that
        // did not have this group — which is the gap the header describes.
        //
        // The namespace is safe to open wholesale: `/sitemaps/*` is served by
        // the sitemap route alone, is public, read-only and secrets-free, and
        // answers an empty `<urlset>` for a section that does not exist.
        alsoRequiresGroups: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/sitemaps/' }),
          /*
            The LINKABLE feed path, `/{collection}/rss.xml` (AGL-2716).

            `/api/collections-rss` is on the exact-path list above and has been
            since the rule went in — but that is the REWRITE TARGET, and a WAF
            matches the path the client asked for. So the only address anybody
            can link to was never covered. MEASURED on production 2026-09-09:
            `https://aglyn.com/blog/rss.xml` answered 429 Vercel Security
            Checkpoint while `/robots.txt` and `/sitemap.xml` beside it
            answered 200.

            A feed is read by feed readers, by agents and by nothing that can
            solve a JavaScript challenge, so this is the same class as the five
            paths above — public, read-only, secrets-free.

            A regex rather than a prefix: the collection slug is the customer's
            own data and cannot be enumerated here, and `pre` has nothing to
            anchor to. Anchored at the END so a page a customer publishes at
            `/rss.xml/something` is not admitted by it.
          */
          Object.freeze({ type: 'path', op: 're', value: '/rss\\.xml$' }),
          /*
            The `.md` SPELLING OF ANY PAGE (AGL-3018).

            `/llms.txt` is on the exact-path list above for a stated reason —
            it is what an UNNAMED agent reads first. That file then tells the
            agent, in its own words, to `append .md to any path`. MEASURED on
            production 2026-09-15, from a plain client with no User-Agent
            games: `/llms.txt` answered 200 and `/index.md` and `/pricing.md`
            answered 429. The invitation was reachable and everything it
            invited the reader to was not, which is the same shape
            `check:agent-readiness` exists to catch one layer up.

            It cost a real reader: the `is-agentic` audit's own agent journey
            was asked what aglyn.com does and who it is for, and reported that
            the site was rate-limited and inaccessible. It answered from
            third-party directories instead of from us.

            Same class as every path above — public, read-only, secrets-free,
            and fetched by clients that cannot solve a JavaScript challenge. It
            is also the CHEAPEST of them to leave open: the markdown route
            answers `s-maxage=300, stale-while-revalidate=3600`, so a scraper
            is served by the edge cache rather than by a function, and it
            resolves the host record and runs `visitorContentRefusal` BEFORE
            `loadPageData`, so a locked site pays for no reads and publishes
            nothing through its own takedown.

            A regex because page paths are the customer's own data and cannot
            be enumerated here. The NEGATIVE LOOKAHEAD is load-bearing and
            mirrors the tenant middleware's own `.md` matcher: without it
            `\\.md$` alone admits `/api/<anything>.md`, and MEASURED, it did —
            `/api/definitely-nothing` answered 429 while
            `/api/definitely-nothing.md` answered 404 from the app. Vercel's
            `ninc` operator does NOT close that hole: `{op: 'ninc', value:
            '/api/'}` stores and validates, and evaluates as a no-op. The
            lookahead was measured working, and is the only form that was.

            Only the `.md` half of what `/llms.txt` offers is open. The other
            half — `Accept: text/markdown` — stays challenged for an unnamed
            client on purpose: a WAF rule is evaluated on every path, so a bare
            header group would un-challenge the whole site for anything sending
            one header, and paths with no markdown variant answer HTML
            (measured: `Accept: text/markdown` on `/search` returns 200
            text/html). Publishing a header that skips our bot protection is
            not a trade worth making; `/llms.txt` enumerates every page, so the
            `.md` door is a complete reading path on its own.
          */
          Object.freeze({
            type: 'path',
            op: 're',
            value: '^/(?!api/|_next/|_static/).*\\.md$',
          }),
        ]),
      }),
      Object.freeze({
        name: 'Public read API bypass',
        why: 'the published OpenAPI document advertised /api/host and /api/screen at an address every agent can read, and both answered a challenge no fetch tool can solve',
        /*
          The endpoints `/openapi.json` DESCRIBES (AGL-2748).

          `/openapi.json` has been on the crawler allowlist above since
          AGL-2716, so any agent can read the contract. Neither endpoint the
          contract names was on it. MEASURED on production 2026-09-10 with the
          default curl User-Agent:

            /openapi.json   200  application/json
            /api/host       429  Vercel Security Checkpoint
            /api/screen     429  Vercel Security Checkpoint

          A document that can be read but not acted on is worse than no
          document: it spends the caller's trust and then refuses them. An
          agent-readiness audit read it exactly that way — it found the
          RateLimit headers declared in the spec, could not observe one on a
          live response, and reported the API as authentication-gated. It is
          not gated. It was unreachable.

          These two are a different class from the discovery documents above,
          and so they are a different rule rather than four more entries on
          that list: they carry their own limiter. `publicReadApiGate` meters
          every address at 600/minute and answers 429 with `RateLimit-*` and
          `Retry-After` (AGL-2722). Removing the challenge here does not remove
          the ceiling — it replaces an unanswerable JavaScript challenge with a
          limit a caller can read and pace against, which is the whole reason
          those headers are published.

          EXACT PATHS, NOT A PREFIX, for the reason the rule above gives and
          one more that is specific to this namespace: `/api/screen/nodes` and
          `/api/screen/not-found` sit directly under it, are internal to the
          render, and must stay challenged. `op: 'pre'` on `/api/screen` would
          admit both. `/api/host` has no such children today, and is written
          `eq` anyway so that adding one is not a silent widening.
        */
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 'eq',
            valueAnyOf: Object.freeze(['/api/host', '/api/screen']),
          }),
        ]),
      }),
      SOCIAL_CRAWLER_BYPASS_RULE,
      AI_AGENT_BYPASS_RULE,
      Object.freeze({
        name: 'Store review + app verification bypass',
        why: "Google Play's and the App Store's URL checks and Apple's and Google's app-association verifiers cannot solve a challenge, so the privacy policy, terms, contact page and /.well-known answered 429 to the reviewers and verifiers the store listings and native apps depend on",
        // Live since 2026-10-15 (AGL-3804). Store listings link the privacy
        // policy and contact page; the native apps' passkeys name
        // `webcredentials:aglyn.com`, so Apple fetches
        // `/.well-known/apple-app-site-association` here, and Google reads
        // `/.well-known/assetlinks.json`. None of those clients runs JavaScript.
        //
        // Every page admitted is public, read-only and secrets-free. `/legal/`
        // and `/.well-known/` are PREFIXES ending in a slash, so the bare
        // `/legal` index and look-alike paths stay challenged; `/support` and
        // `/contact` are EXACT paths.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'eq', valueAnyOf: Object.freeze(['/support', '/contact']) }),
        ]),
        alsoRequiresGroups: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/legal/' }),
          Object.freeze({ type: 'path', op: 'pre', value: '/.well-known/' }),
        ]),
      }),
      SITE_IMPORT_BYPASS_RULE,
      Object.freeze({
        name: 'WooCommerce API bypass',
        why: "apps that link a store only through their WooCommerce connector (Tapstitch) call the store's /wp-json from their own servers, which cannot solve a challenge, so every call answered 429 and no store could link",
        // Live since 2026-12-02 (AGL-4265). Every store answers WooCommerce's
        // REST API at `/wp-json/…` on its own domain; the tenant middleware
        // rewrites it to the commerce plugin's machine route. Removing the
        // challenge does not open it: every call but the public index needs
        // the link's own key (`wooCredentials`, bound to one site), and the
        // route meters each site and address itself (`WOO_RATE_LIMIT`,
        // answering WooCommerce's own 429). A PREFIX without a trailing
        // slash, because clients call the bare `/wp-json` index too.
        // `/wc-auth/` stays challenged: a person's browser opens it.
        conditions: Object.freeze([Object.freeze({ type: 'path', op: 'pre', value: '/wp-json' })]),
      }),
      TECH_DETECTOR_BYPASS_RULE,
    ]),
    rateLimitRules: Object.freeze([MEDIA_CDN_RATE_LIMIT_RULE]),
  }),
  Object.freeze({
    project: 'aglyn-docs',
    label: 'docs',
    expect: 'protected',
    serves: 'docs.aglyn.com',
    bypassRules: Object.freeze([
      PROBE_BYPASS_RULE,
      SOCIAL_CRAWLER_BYPASS_RULE,
      // The API reference is the one surface an agent MUST be able to read to
      // call anything (AGL-2716), so this project carries the allowlist for
      // the same reason the tenant does.
      AI_AGENT_BYPASS_RULE,
      Object.freeze({
        name: 'Crawler metadata bypass',
        why: 'robots.txt and sitemap.xml answered 429, so the exclusions and the URL set a crawler is meant to read were both unreachable',
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 'eq',
            valueAnyOf: Object.freeze(['/robots.txt', '/sitemap.xml']),
          }),
        ]),
      }),
      Object.freeze({
        name: 'Store review + app verification bypass',
        why: "Google Play's Data safety form links this page for account deletion, and Play's URL check cannot solve a challenge, so it answered 429 and the listing was flagged",
        // Live since 2026-10-15 (AGL-3804). EXACT PATH, both spellings: the
        // WAF matches the path the client asked for, and the trailing-slash
        // form answers a 308 to the bare one. The rest of the docs stay
        // challenged.
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 'eq',
            valueAnyOf: Object.freeze([
              '/workspace-and-billing/manage-account',
              '/workspace-and-billing/manage-account/',
            ]),
          }),
        ]),
      }),
    ]),
  }),
  Object.freeze({
    project: 'aglyn-console',
    label: 'console',
    expect: 'protected',
    serves: 'app.aglyn.com — sign-in, billing, and the staff surfaces',
    // Enabled 2026-08-21 (AGL-2483), after this checker found that no config
    // had EVER existed here: a scripted User-Agent reached sign-in and billing
    // with a plain 200 while the marketing site answered the identical request
    // with a challenge — the protection was on backwards.
    //
    // Order mattered more than the decision. The rules below went in FIRST,
    // while nothing was being challenged, and bot protection was turned on
    // second; enabling it first would have challenged Stripe's webhook and all
    // ten scheduled jobs. Note that the managed rule MUST be set through
    // PATCH `managedRules.update`, never a config PUT — see the header above.
    bypassRules: Object.freeze([
      PROBE_BYPASS_RULE,
      Object.freeze({
        name: 'Machine traffic bypass',
        why: "Stripe's webhook and the ten CRON_SECRET jobs would be challenged, silently breaking billing and every scheduled job",
        // Each of these enforces its OWN auth — a Stripe signature or a bearer
        // secret — so this bypasses the bot challenge and nothing else.
        // Verified in both directions on the day it went in: a wrong-secret
        // request reached the app and was refused 401, and an ordinary console
        // route answered the same client 429.
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 'eq',
            valueAnyOf: Object.freeze([
              '/api/billing/webhook',
              '/api/billing/report-usage',
              '/api/billing/usage-alerts',
              '/api/billing/usage-email',
              '/api/admin/audit-archive',
              '/api/admin/backfill-scope',
              '/api/admin/finish-domain-attachments',
              '/api/admin/firestore-export',
              '/api/admin/reap-plugin-artifacts',
              '/api/admin/reverify-plugin-versions',
              '/api/admin/run-erasures',
              // The marketing plugin's machine callers, live on the rule but
              // undeclared here until 2026-08-31. Each enforces its own auth
              // ahead of any work: `email/events` verifies the Svix HMAC of
              // the Resend webhook against `RESEND_WEBHOOK_SECRET` and answers
              // 401 without it, and both cron routes compare `x-cron-secret`
              // against `CRON_SECRET`. Same standard as the eleven above — the
              // bypass removes the bot challenge and nothing else.
              '/api/email/events',
              '/api/campaigns/process-scheduled',
              '/api/lists/materialize',
              // The CRM's inbound capture webhook, added to the rule on
              // 2026-09-08 with the route itself. Resend signs every delivery
              // with the Svix HMAC the route checks against
              // `CRM_INBOUND_WEBHOOK_SECRET`, answering 401 without it and 501
              // when the secret is absent, so the bypass again removes the bot
              // challenge and nothing else.
              '/api/crm/inbound',
              // The hourly task-reminder job (AGL-2659), added on 2026-09-08
              // when its first beat was challenged. Same shape as the two
              // cron routes above: the route compares `x-cron-secret` (or a
              // bearer) against `CRON_SECRET` and answers 401 without it,
              // and 501 when the secret is unset.
              '/api/crm/task-reminders',
            ]),
          }),
        ]),
        // The health routes ride the same rule as a `pre` group, which the
        // per-group loop below tolerates: a group carrying `path pre
        // /api/health` fails the `eq` expectation above. Declared separately
        // so that stays honest rather than silently excused — and, since
        // AGL-2520, so its absence is a finding: without this group every
        // health route is challenged and `uptime-probe.yml` reads a false
        // outage.
        alsoRequiresGroups: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/health' }),
        ]),
      }),
      Object.freeze({
        name: 'Cron bypass',
        why: 'the two reaper jobs were answered with a 403 checkpoint on 2026-09-07 because the path list above named neither — a job route the list does not name is a job that goes silent',
        // ADDED 2026-09-07 (AGL-2642). BOTH conditions are load-bearing, as
        // for the tenant's job runner: the path prefix alone would lift the
        // challenge from every admin and billing route, and the header alone
        // would lift it site-wide for anyone who guessed the header's name.
        // Each route still compares the header's VALUE against CRON_SECRET,
        // so the bypass removes the bot challenge and nothing else — verified
        // on the day it went in: a wrong-secret POST reached the app and was
        // refused 401 JSON, a header-less POST was answered 429 HTML.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 're', value: '^/api/(admin|billing)/' }),
          Object.freeze({ type: 'header', op: 'ex', key: 'x-cron-secret' }),
        ]),
      }),
      Object.freeze({
        name: 'Customer REST API bypass',
        why: 'the paid customer REST API answered a 429 challenge page to every machine client — curl, Postman, node-fetch, a Go client and a well-formed bearer call all got HTML where they expected the JSON envelope, so an entitlement people pay for could not be called at all',
        // ADDED 2026-09-10 (AGL-2727). Measured against production first: five
        // ordinary API clients and an `Authorization:`-bearing request were
        // all answered `429 text/html`. `app.aglyn.com/api/v1` is the
        // documented base URL — 73 references in the repo — so this was not a
        // corner of the product, it was the whole programmatic surface.
        //
        // Exactly the argument the Machine traffic bypass above already makes,
        // applied to the one machine caller it forgot: `/api/v1` enforces its
        // OWN auth. `apps/console/utils/api-v1.ts` resolves an API key, gates
        // on the org's entitlement, and carries both a per-key
        // `consumeRateLimit` and a pre-auth `checkRateLimit` budget on
        // unproductive key lookups. A bot challenge in front of that is
        // redundant against a caller holding a key and fatal to one that is
        // not a browser.
        //
        // PREFIX, not the exact paths the sibling rule uses: `/api/v1` is a
        // catch-all route whose surface is the API's own resource list, so an
        // exact list here would go stale the first time a resource is added —
        // and the failure would again be a customer's integration answering
        // HTML, which is the thing this rule exists to stop.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/v1' }),
        ]),
      }),
      Object.freeze({
        name: 'Plugin loader control plane bypass',
        why: 'plugins.aglyn.com/load fetches both of these SERVER-SIDE and can carry no bypass header; challenged, a site on a verified custom domain cannot frame a plugin at all',
        // ADDED 2026-08-23 (AGL-2483), repairing a live break that the console
        // enablement two days earlier had introduced and nothing had noticed.
        //
        // `tools/plugin-loader/origin/api/load.mjs` fetches two PUBLIC,
        // unauthenticated, read-only console endpoints from inside its own
        // serverless function, to build the sandbox document's CSP:
        //
        //   /api/marketplace/listing-versions  → the plugin's declared
        //       `connect-src` origins
        //   /api/plugin-host-origins/{hostId}  → the framing site's VERIFIED
        //       custom domain, for `frame-ancestors`
        //
        // A function's `fetch` has no browser to solve a challenge and cannot
        // be given the probe token — that token is scoped to our own scripts,
        // and production infrastructure must not borrow it. So both calls got
        // a 429 checkpoint, `fetchJson` folded them to null, and the loader
        // took its fail-strict path. Failing CLOSED is the right design, but
        // the SECOND consequence is a hard outage rather than a degradation:
        // with no extra ancestor, `frame-ancestors` omits the customer's own
        // domain and the browser blocks the iframe outright — a blank plugin
        // on every custom-domain site, with the reason only in a console log.
        //
        // MEASURED on 2026-08-23, before and after, on host `DXnRbPH4CQ`
        // (cname aglyn.com):
        //   before  frame-ancestors app.aglyn.com *.aglyn.app
        //   after   frame-ancestors app.aglyn.com *.aglyn.app https://aglyn.com
        // and a host id with no custom domain still gains nothing, so the
        // difference is the lookup succeeding rather than a blanket widening.
        //
        // The break was LATENT, not an active outage — worth keeping straight
        // so nobody re-derives a panic from this comment. Every code plugin
        // with a live install is `trust: 'realm'`, and realm bundles run in
        // the app realm, never through this iframe; no published version
        // declares a network origin either. Both consequences were loaded and
        // pointed with nothing yet in front of them: the first sandbox-tier
        // install on a custom domain, or the first declared network origin,
        // would have hit it — and would have read as a plugin bug.
        //
        // Scope: both endpoints are public by design and read-only. The
        // publisher view of listing-versions (`?scope=publisher`) verifies its
        // own Firebase ID token and 401s without one, so this bypasses the bot
        // challenge and nothing else. `eq` on listing-versions is deliberate —
        // `pre` would also admit `/api/marketplace/listing-versions-*`.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'eq', value: '/api/marketplace/listing-versions' }),
        ]),
        // The host-origins lookup carries the id as a path segment, so it can
        // only be matched by prefix. Declared as an alternate group shape for
        // the same reason `/api/health` is above — and required for the same
        // reason: without it, a custom-domain site cannot frame a plugin at
        // all, which is the outage this whole rule exists to prevent.
        alsoRequiresGroups: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/plugin-host-origins' }),
        ]),
      }),
      Object.freeze({
        name: 'Public asset delivery bypass',
        why: "every image in every campaign email is served from this project's media CDN, and Gmail's image proxy cannot solve a challenge, so all of them rendered broken",
        // ADDED 2026-09-01, alongside the tenant rule of the same name.
        // `render-system-email.ts` resolves mailed images to the CONSOLE's
        // `/api/media/cdn` mount rather than the tenant's, so protecting this
        // project on 2026-08-21 broke images in mail without touching a site.
        //
        // Same scope argument as the tenant rule: anonymous public delivery,
        // no caller identity to verdict, and `serveMediaCdn` still enforces
        // lockdown on both mounts.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/media/cdn' }),
        ]),
      }),
      Object.freeze({
        name: 'Crawler metadata bypass',
        why: 'a crawler must be able to read robots.txt for its exclusions to be honored at all',
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'eq', value: '/robots.txt' }),
        ]),
      }),
      Object.freeze({
        name: 'Click-tracking link bypass',
        why: 'a mail client, a link preview or a corporate link scanner opening a tracked sequence link was answered with a 429 challenge instead of the redirect, and a link host could never pass its own HTTPS probe',
        // ADDED 2026-09-23 (AGL-3306). Recipient links: the redirect is the
        // whole of the answer, it takes no session, and the scanner case is
        // handled by the route itself — a scanner is redirected exactly as a
        // person is and counted apart (`click-tracking.ts`). A challenge in
        // front of it protects nothing and turns the link into a page that
        // reads, to a security gateway, as a broken link in a suspicious
        // email.
        //
        // The main group is a `links.` HOST and a path shaped like a link id
        // or the verification probe — BOTH load-bearing. Host-only would lift
        // the challenge from every console route reached through a link
        // domain; the middleware already 404s those, but a bypass should not
        // rely on the layer behind it. `links.` hosts reach this project only
        // when a link domain is attached to it (Sequences → Link domains),
        // and `links.<workspace domain>` is CNAMEd to the mail provider, so
        // it never arrives here at all.
        conditions: Object.freeze([
          Object.freeze({ type: 'host', op: 'pre', value: 'links.' }),
          Object.freeze({ type: 'path', op: 're', value: '^/([A-Za-z0-9]{6,32}|_aglyn/link-host)$' }),
        ]),
        // The same links on the console's own address: every short link sent
        // before a link domain was verified, and the signed links sent before
        // AGL-3297. Prefix on the short route because the id is a path
        // segment; `eq` on the signed route, whose token is a query string.
        alsoRequiresGroups: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/outreach/l/' }),
          Object.freeze({ type: 'path', op: 'eq', value: '/api/outreach/click' }),
        ]),
      }),
      Object.freeze({
        name: 'Shipping connector bypass',
        why: "ShipStation's order import and shipment notices and ShippingEasy's shipment callback are calls from the shipping apps' own servers, which cannot solve a challenge, so a challenged connector imports nothing and marks nothing shipped",
        // Declared 2026-10-07 and live on the console project since
        // 2026-10-12 (AGL-3613, AGL-3633).
        //
        // Same argument as the Machine traffic bypass: each route enforces
        // its OWN auth before it reads anything. ShipStation's Custom Store
        // presents the site's HTTP Basic pair, compared as digests in constant
        // time (`server/shipstation.ts`); ShippingEasy signs each callback with
        // the merchant's API secret, an HMAC over the path, query and body
        // (`server/shippingeasy.ts`). Neither caller can send a header we
        // invent, so a header condition is unavailable, and an unproven
        // caller is answered 401 by the route and learns nothing about the
        // site. Both carry their own per-site, per-address rate limit.
        //
        // PREFIX, one group per connector, because the site id is a path
        // segment. Each prefix ends in a slash, so it admits only that
        // connector's `/{hostId}` route and never a sibling path that merely
        // starts the same way.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/commerce/shipstation/' }),
        ]),
        alsoRequiresGroups: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/commerce/shippingeasy/' }),
        ]),
      }),
      Object.freeze({
        name: 'Store review + app verification bypass',
        why: "Apple's AASA fetcher and Google's Digital Asset Links verifier read /.well-known for the native apps' app links and cannot solve a challenge, so a challenged file means app links never verify",
        // Live since 2026-10-15 (AGL-3804). The apps' entitlements name
        // `applinks:app.aglyn.com`. A PREFIX ending in a slash admits only the
        // `/.well-known/` namespace; the middleware answers each file there or
        // a 404, and nothing under it is authenticated.
        //
        // The same prefix is what lets OpenAI's plugin directory read its
        // domain proof, `/.well-known/openai-apps-challenge` (AGL-4225): that
        // fetcher cannot solve a challenge either, and the file needs no rule
        // of its own while this one stands.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/.well-known/' }),
        ]),
      }),
      Object.freeze({
        name: 'MCP + connector sign-in bypass',
        why: 'every MCP client and its servers call these from a non-browser HTTP stack and cannot solve a challenge, so POST /api/mcp answered a 429 challenge and no assistant could connect or sign in',
        // Live since 2026-11-16 (AGL-4225). Measured first as a stranger:
        // `POST /api/mcp` was 429 while `/api/v1/me` was 401. After: 401 with
        // the JSON envelope, and `/oauth/authorize`, `/api/oauth/consent` and
        // `/api/mcp/<anything else>` still 429.
        //
        // Each route does its own auth and limits: `/api/mcp` authenticates a
        // bearer before parsing and carries the pre-auth lookup budget;
        // register, token and revoke carry per-address budgets; the server
        // card is public static metadata.
        //
        // EXACT paths, anchored at both ends. The consent page and its
        // session-authenticated call stay challenged because they run in a
        // person's browser, and the discovery documents are admitted by the
        // `/.well-known/` rule above, not here.
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 're',
            value: '^/api/(mcp(/server-card)?|oauth/(register|token|revoke))$',
          }),
        ]),
      }),
      Object.freeze({
        name: 'Console favicon bypass',
        why: "directories and favicon services fetch the console's tab icon from a non-browser HTTP stack and cannot solve a challenge, so a connector listing drew a placeholder where the icon belongs",
        // Live since 2026-11-18 (AGL-4225). Measured first as a stranger:
        // `/favicon.ico` was 429. After: 200 `image/vnd.microsoft.icon`, and
        // `/favicon.icox`, `/` and `/_static/images/brand/icon-256x256.png`
        // still 429.
        //
        // ONE exact path, anchored at both ends: a public static file that
        // carries no data and that the middleware matcher already skips.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 're', value: '^/favicon\\.ico$' }),
        ]),
      }),
      Object.freeze({
        name: 'Native app API bypass',
        why: "the iOS, Android and desktop apps call console routes from URLSession/OkHttp, which cannot solve a challenge, so sign-up, SSO, passkeys, invites, the desktop hand-off and every signed-in call answered 429 HTML to the apps",
        // Live since 2026-10-15 (AGL-3800). Found while the round-3 store
        // builds were in TestFlight and Play internal testing: the console's
        // bot protection answers every non-browser client with a challenge
        // (measured for bearer-carrying clients in AGL-2727), and nothing
        // here covered the native apps' ~200 console routes.
        //
        // TWO mouths. The first is any `/api/` call carrying a JWT-shaped
        // bearer. Every such route verifies the Firebase ID token itself and
        // answers 401 without a valid one, so the bypass removes the bot
        // challenge and nothing else. The regex keeps a junk `Bearer x`, or
        // a bare `Authorization`, challenged.
        conditions: Object.freeze([
          Object.freeze({ type: 'path', op: 'pre', value: '/api/' }),
          Object.freeze({
            type: 'header',
            op: 're',
            key: 'authorization',
            value: '^Bearer [A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$',
          }),
        ]),
        // The second is the pre-sign-in doors, which have no token yet: the
        // SSO hand-off redeem (single-use PKCE), SSO and identifier lookup,
        // password reset, and passkey sign-in. All except `sso-lookup` carry
        // their own rate limit; `sso-lookup` returns only the public routing
        // facts the web sign-in page already reads. EXACT paths, anchored at
        // both ends, so a look-alike such as `/api/auth/sso-lookupX` stays
        // challenged.
        alsoRequiresGroups: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 're',
            value:
              '^/api/auth/(native-handoff/redeem|sso-lookup|resolve-identifier|send-password-reset|passkeys/signin/(options|verify))$',
          }),
        ]),
      }),
      Object.freeze({
        name: 'Plugin webhook bypass',
        why: "shipping, fulfillment, print-on-demand, courier and delivery services post their webhooks from their own servers, which cannot solve a challenge, so a challenged webhook never reaches its route and shipments, tracking and order updates are lost",
        // Live since 2026-10-16 (AGL-3846). Found when ShipMonk was already
        // offered: an unsigned POST to each fulfillment network's webhook was
        // answered 429 HTML, so a connected merchant's shipment notices never
        // arrived and only the 15-minute read-back covered for them.
        //
        // Same argument as the Shipping connector bypass: each route proves
        // its caller before it reads anything (an HMAC signature, a token in
        // its address or a header it was registered with) and answers an
        // unproven caller 401, and no vendor can send a header we invent.
        //
        // ONE regex naming each route EXACTLY, anchored at both ends, so a
        // plugin's other routes and a look-alike such as `.../shipmonkX` stay
        // challenged. A new webhook route is challenged until it is added
        // here and to the live rule.
        conditions: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 're',
            value:
              '^/api/(fulfillment-networks/webhooks/(shipbob|shipmonk|flexport)|print-on-demand/webhooks/(printful|printify)|shipping/webhooks/(shippo|easypost|easyship|sendcloud)|couriers/webhooks/doordash|delivery-apps/webhooks/(doordash|uber-eats|grubhub))$',
          }),
        ]),
      }),
      Object.freeze({
        name: 'Signed-out page preview bypass',
        why: "a link-preview crawler cannot solve a challenge, so a shared sign-in or sign-up link drew no card: the page answered 429 and so did the picture its tags name",
        // Live since 2026-12-15. Measured first as a previewer: all six pages
        // and both images were 429. After: 200 with `og:image`, and `/`,
        // `/signinx`, `/billing` and `/_static/images/brand/icon-256x256.png`
        // still 429; the pages stay 429 to a client that is not a previewer.
        //
        // TWO mouths. The first is the preview crawlers, by the same
        // User-Agent list the tenant and docs rules carry, on the six
        // signed-out pages and nowhere else. EXACT paths, anchored at both
        // ends. Each is public HTML that reads no session, so the bypass
        // removes the bot challenge and nothing else. A new signed-out page
        // previews bare until it is added here and to the live rule.
        conditions: Object.freeze([
          SOCIAL_CRAWLER_BYPASS_RULE.conditions[0],
          Object.freeze({
            type: 'path',
            op: 're',
            value: '^/(signin|signup|reset-password|account-recovery|verify-email|sso)$',
          }),
        ]),
        // The second is the two pictures those pages name: the share card and
        // the phone icon. No User-Agent condition, because a previewer often
        // fetches the picture from a different client than the page (Slack's
        // image proxy is not Slackbot). Two static files, public, no data.
        alsoRequiresGroups: Object.freeze([
          Object.freeze({
            type: 'path',
            op: 're',
            value:
              '^/_static/images/(social/aglyn-console-social-card|brand/app-icon/light-solid-180)\\.png$',
          }),
        ]),
      }),
    ]),
    // The console mount is the one mailed images resolve to, so Gmail's image
    // proxy and every campaign image land on this copy of the rule.
    rateLimitRules: Object.freeze([MEDIA_CDN_RATE_LIMIT_RULE]),
  }),
  Object.freeze({
    project: 'aglyn-plugins',
    label: 'plugins',
    expect: 'unprotected',
    serves: 'plugins.aglyn.com — the plugin loader origin',
    // ── REVIEWED 2026-08-23 (AGL-2483). Verdict: NOT a confidentiality or
    //    integrity exposure. Left unprotected ON PURPOSE, with the reasoning
    //    written down so the next person does not have to re-derive it.
    //
    // This origin serves exactly two things, and nothing else (`/` is a 404):
    //
    //   GET /load          the sandbox HTML shell plus a per-request CSP.
    //                      No secrets, no user data, no auth, no session. Its
    //                      whole content ships in this repo.
    //   GET /artifacts/*   an edge rewrite to the console's
    //                      /api/plugin-artifacts/*, which streams
    //                      content-addressed plugin bundles.
    //
    // CONFIDENTIALITY — nothing to leak. Bundles are deliberately public
    // code: the marketplace lists them, and the serving route says so in as
    // many words. A URL needs the exact sha256, and anyone entitled to the
    // listing already has it. A WAF would gate a read that is public by
    // design.
    //
    // INTEGRITY — a WAF in front of our own origin cannot change which bytes
    // we serve, and every property that matters is already enforced by the
    // consumer, not the edge: every loader re-hashes the bundle against the
    // pinned sha256 before executing a byte, realm bundles additionally carry
    // a platform Ed25519 signature, the iframe owns its own sandbox attribute
    // (4e4192b6f), and the served CSP is per-manifest. The real integrity
    // risk is a malicious plugin getting PUBLISHED, which review answers and
    // a firewall does not touch.
    //
    // WHAT IS ACTUALLY EXPOSED — cost and availability. `/load` answers
    // `Cache-Control: private, no-store`, so every request is a function
    // invocation, and each one makes up to TWO further calls to the console.
    // That is an unauthenticated, uncacheable ~3x amplifier. Someone hammering
    // it runs up a bill; they do not get data and they do not get code
    // execution. A bill is not a breach, and the proportionate answer is not
    // a WAF.
    //
    // WHY NOT A CHALLENGE, EVER: `/load` is fetched by visitors to customer
    // sites and by the plugin iframe itself — traffic we neither control nor
    // can hand a bypass header. A challenge here breaks live customer sites.
    // Ruled out on the merits, not deferred.
    //
    // IF ABUSE EVER APPEARS, in order of proportionality: (1) make `/load`
    // cacheable — it is a pure function of its query string, and an s-maxage
    // would let the CDN absorb a flood for free, which is a bigger win than
    // any rule here; (2) a Vercel rate-limit custom rule on `/load` keyed by
    // IP, generous enough that a real visitor never meets it; (3) managed bot
    // protection in `log` action for visibility only. Never `challenge`,
    // never `deny`.
    gap: 'No config has ever existed. REVIEWED 2026-08-23 and deliberately left open: this origin serves only a secrets-free sandbox HTML shell and content-addressed plugin bundles that are public by design and hash-verified (realm: signature-verified) by every consumer before execution, so there is no confidentiality or integrity exposure for a WAF to close. The real exposure is cost/availability — /load is no-store, so every request is a function invocation plus up to two console calls. A challenge is ruled out on the merits: /load is fetched by customer-site visitors and by the plugin iframe, traffic we cannot give a bypass header to. See the comment above this entry for the proportionate controls if abuse ever appears. AGL-2483.',
  }),
])

/**
 * Startup mode guard, mirroring the one in `verify-production-aliases.mjs`
 * (AGL-1610): an entry that declares no mode, or an unprotected entry with no
 * rationale, is the shape that produces an unguarded green. Fail at startup
 * rather than reporting on it.
 *
 * @returns {string[]} problems; empty means the table is well-formed.
 */
export function validatePostureTable(table) {
  const problems = []
  const seen = new Set()
  for (const entry of table) {
    const name = entry?.project ?? '(unnamed)'
    if (typeof entry?.project !== 'string' || entry.project.length === 0) {
      problems.push('an entry has no `project` name')
      continue
    }
    if (seen.has(entry.project)) problems.push(`duplicate entry for "${entry.project}"`)
    seen.add(entry.project)

    if (entry.expect !== 'protected' && entry.expect !== 'unprotected') {
      problems.push(`"${name}": \`expect\` must be 'protected' or 'unprotected', got ${JSON.stringify(entry.expect)}`)
      continue
    }
    if (entry.expect === 'protected') {
      if (!Array.isArray(entry.bypassRules)) {
        problems.push(`"${name}": a protected entry needs a \`bypassRules\` array (use [] for none)`)
        continue
      }
      for (const rule of entry.bypassRules) {
        if (typeof rule?.name !== 'string' || rule.name.length === 0) {
          problems.push(`"${name}": a bypass rule has no \`name\``)
        }
        if (!Array.isArray(rule?.conditions) || rule.conditions.length === 0) {
          // A bypass rule with no declared conditions asserts nothing about
          // scope, which is precisely the decay this checker exists to catch.
          problems.push(
            `"${name}": bypass rule "${rule?.name ?? '?'}" declares no conditions — ` +
              'a hole through bot protection must have its scope asserted',
          )
        }
        // Both multi-mouth mechanisms assert nothing when empty, and an empty
        // one reads exactly like a populated one at a glance (AGL-2520). An
        // empty `valueAnyOf` is worse than absent: `conditionSatisfies` would
        // reject EVERY live value, so the rule would report as fully decayed.
        for (const condition of rule?.conditions ?? []) {
          if (!Object.prototype.hasOwnProperty.call(condition ?? {}, 'valueAnyOf')) continue
          if (Array.isArray(condition.valueAnyOf) && condition.valueAnyOf.length > 0) continue
          problems.push(
            `"${name}": bypass rule "${rule?.name ?? '?'}" declares an empty \`valueAnyOf\` — ` +
              'give it the paths the rule really carries, or drop the key and use `value`',
          )
        }
        for (const condition of rule?.conditions ?? []) {
          if (!Object.prototype.hasOwnProperty.call(condition ?? {}, 'valueMinLength')) continue
          if (Number.isInteger(condition.valueMinLength) && condition.valueMinLength > 0) continue
          problems.push(
            `"${name}": bypass rule "${rule?.name ?? '?'}" declares a \`valueMinLength\` that is not a positive whole number`,
          )
        }
        if (rule?.follows !== undefined) {
          // Asserted against the live order in `evaluateProject`. Naming a
          // rule that is not declared would look for nothing and pass.
          const limits = Array.isArray(entry.rateLimitRules) ? entry.rateLimitRules : []
          if (!limits.some((limit) => limit?.name === rule.follows)) {
            problems.push(
              `"${name}": bypass rule "${rule?.name ?? '?'}" \`follows\` "${rule.follows}", ` +
                'which is not a declared rate-limit rule of this project',
            )
          }
        }
        if (Object.prototype.hasOwnProperty.call(rule ?? {}, 'alsoRequiresGroups')) {
          if (!Array.isArray(rule.alsoRequiresGroups) || rule.alsoRequiresGroups.length === 0) {
            problems.push(
              `"${name}": bypass rule "${rule?.name ?? '?'}" declares an empty ` +
                '`alsoRequiresGroups` — remove the key rather than declaring no alternates',
            )
          }
        }
      }
      if (Object.prototype.hasOwnProperty.call(entry, 'rateLimitRules')) {
        if (!Array.isArray(entry.rateLimitRules)) {
          problems.push(`"${name}": \`rateLimitRules\` must be an array`)
        } else {
          const bypassNames = new Set(entry.bypassRules.map((rule) => rule?.name))
          for (const rule of entry.rateLimitRules) {
            problems.push(...rateLimitDeclarationProblems(name, rule, bypassNames))
          }
        }
      }
    }
    if (entry.expect === 'unprotected' && (typeof entry.gap !== 'string' || entry.gap.trim().length === 0)) {
      problems.push(`"${name}": an 'unprotected' entry must carry a \`gap\` rationale`)
    }
    if (entry.expect === 'unprotected' && Object.prototype.hasOwnProperty.call(entry, 'rateLimitRules')) {
      // Never read for an unprotected entry, so declaring one would be a
      // promise the checker silently does not keep.
      problems.push(`"${name}": an 'unprotected' entry cannot declare \`rateLimitRules\``)
    }
  }
  return problems
}

/** The values Vercel accepts for what a rate-limit rule does past its limit. */
const RATE_LIMIT_EXCEEDED_ACTIONS = Object.freeze(['log', 'rate_limit', 'challenge', 'deny'])

/**
 * One rate-limit declaration's shape problems. Each is a way for the
 * declaration to assert less than it appears to: no conditions means no scope
 * check, a window outside Vercel's 10 s to 10 min range can never match a live
 * rule, and a `precedes` naming no declared bypass means the ordering check
 * looks for a rule that is not there and passes vacuously.
 */
function rateLimitDeclarationProblems(projectName, rule, bypassNames) {
  const problems = []
  const label = `"${projectName}": rate-limit rule "${rule?.name ?? '?'}"`
  if (typeof rule?.name !== 'string' || rule.name.length === 0) {
    problems.push(`"${projectName}": a rate-limit rule has no \`name\``)
  }
  if (!Array.isArray(rule?.conditions) || rule.conditions.length === 0) {
    problems.push(`${label} declares no conditions — a rule with none counts every request on the project`)
  }
  const limit = rule?.rateLimit
  if (limit?.algo !== 'fixed_window' && limit?.algo !== 'token_bucket') {
    problems.push(`${label} needs \`rateLimit.algo\` 'fixed_window' or 'token_bucket'`)
  }
  if (!Number.isInteger(limit?.window) || limit.window < 10 || limit.window > 600) {
    problems.push(`${label} needs a whole-second \`rateLimit.window\` from 10 to 600`)
  }
  if (!Number.isInteger(limit?.limit) || limit.limit < 1) {
    problems.push(`${label} needs a positive whole \`rateLimit.limit\``)
  }
  if (!Array.isArray(limit?.keys) || limit.keys.length === 0) {
    problems.push(`${label} needs at least one \`rateLimit.keys\` entry`)
  }
  if (!RATE_LIMIT_EXCEEDED_ACTIONS.includes(rule?.exceeded)) {
    problems.push(`${label} needs \`exceeded\` set to one of ${RATE_LIMIT_EXCEEDED_ACTIONS.join(', ')}`)
  }
  if (rule?.precedes !== undefined && !bypassNames.has(rule.precedes)) {
    problems.push(`${label} \`precedes\` "${rule.precedes}", which is not a declared bypass rule of this project`)
  }
  return problems
}

/** Human-readable condition, with any secret value redacted. */
export function describeCondition(condition) {
  const key = typeof condition?.key === 'string' && condition.key.length > 0 ? ` ${condition.key}` : ''
  if (Number.isInteger(condition?.valueMinLength)) {
    return `${condition.type}${key} ${condition.op} <at least ${condition.valueMinLength} characters, redacted>`
  }
  if (condition?.valueNonEmpty === true) return `${condition.type}${key} ${condition.op} <non-empty, redacted>`
  if (condition?.op === 'ex') return `${condition.type}${key} exists`
  if (Array.isArray(condition?.valueAnyOf)) {
    return `${condition.type}${key} ${condition.op} one of ${condition.valueAnyOf.length} declared paths`
  }
  const value = condition?.value === undefined ? '' : ` "${condition.value}"`
  return `${condition?.type}${key} ${condition?.op}${value}`
}

/**
 * A LIVE condition, as a finding prints it (AGL-4085). The API returns a
 * header rule's secret in the clear, and a scope finding names what the
 * offending group matches: a group that kept the secret and lost its other
 * condition would print the secret into a public Actions log. So a live
 * header condition's value is never printed, except a regular expression,
 * which is a pattern (`^Bearer …`) and not a shared secret.
 */
export function describeLiveCondition(condition) {
  if (condition?.type === 'header' && condition?.op !== 're' && condition?.op !== 'ex') {
    const key = typeof condition?.key === 'string' && condition.key.length > 0 ? ` ${condition.key}` : ''
    const length = String(condition?.value ?? '').length
    return `header${key} ${condition.op} <${length} characters, redacted>`
  }
  return describeCondition(condition)
}

/**
 * Does a live condition satisfy a required one? Every declared facet must
 * match; facets the expectation omits are not constrained.
 */
function conditionSatisfies(required, actual) {
  if (actual === null || typeof actual !== 'object') return false
  if (actual.type !== required.type) return false
  if (actual.op !== required.op) return false
  if (required.key !== undefined && String(actual.key ?? '') !== required.key) return false
  if (required.value !== undefined && String(actual.value ?? '') !== required.value) return false
  if (required.valueNonEmpty === true && String(actual.value ?? '').length === 0) return false
  // A secret's length, never its value (AGL-4085): a value typed by hand
  // into the dashboard, `test` say, is a finding and not a pass.
  if (Number.isInteger(required.valueMinLength) && String(actual.value ?? '').length < required.valueMinLength) {
    return false
  }
  // `valueAnyOf` is for a rule that is ONE hole with several mouths: the
  // console's machine-traffic bypass lists a dozen paths, one per OR'd group,
  // so the groups do NOT all carry the same value. Declaring the allowlist
  // keeps the scope assertion intact in both directions — a group whose path
  // is not on the list fails, so the rule cannot be widened by appending a
  // thirteenth group for a route nobody declared.
  if (Array.isArray(required.valueAnyOf) && !required.valueAnyOf.includes(String(actual.value ?? ''))) {
    return false
  }
  return true
}

/** The mitigation action of a live rule, tolerating both response shapes. */
export function ruleAction(rule) {
  const nested = rule?.action?.mitigate?.action
  if (typeof nested === 'string') return nested
  if (typeof rule?.action === 'string') return rule.action
  return null
}

/**
 * Assert one expected bypass rule against the live rule of the same name.
 *
 * TWO assertions, and neither implies the other (see the header):
 *
 *  - **Scope.** EVERY `conditionGroup` must carry EVERY required condition.
 *    Groups are OR'd, so checking "some group matches" would pass a rule that
 *    had a second, wide-open group appended to it.
 *  - **Coverage.** Every declared `valueAnyOf` value and every declared
 *    `alsoRequiresGroups` shape must be carried by SOME live group. Both of
 *    those describe what a group is permitted to be, and a permission is
 *    satisfied by a group that is not there — so without this a rule can lose
 *    a mouth, or never grow the one the table says it has, and still report a
 *    clean match.
 *
 * @returns {string[]} findings; empty means the rule is present and still scoped.
 */
export function evaluateRule(expectedRule, liveRule) {
  const findings = []
  const label = `bypass rule "${expectedRule.name}"`

  if (liveRule === null || liveRule === undefined) {
    return [`${label} is MISSING — ${expectedRule.why ?? 'declared in the posture table'}`]
  }
  if (liveRule.active !== true) findings.push(`${label} is present but INACTIVE`)
  if (liveRule.valid === false) findings.push(`${label} is marked invalid by Vercel`)

  const action = ruleAction(liveRule)
  if (action !== 'bypass') {
    findings.push(`${label} no longer mitigates with "bypass" (found ${JSON.stringify(action)})`)
  }

  const groups = Array.isArray(liveRule.conditionGroup) ? liveRule.conditionGroup : []
  if (groups.length === 0) {
    findings.push(`${label} has NO condition groups — it would match every request`)
    return findings
  }

  findings.push(
    ...groupScopeFindings({ expectedRule, groups, label, widened: 'the bypass has widened', verb: 'bypasses' }),
  )

  findings.push(...uncoveredDeclarations(expectedRule, groups, label))

  return findings
}

/**
 * The SCOPE half, shared by bypass and rate-limit rules: every live group must
 * carry every required condition, or match a declared alternate shape. Groups
 * are OR'd, so one looser group appended beside a narrow one widens the whole
 * rule without touching the group that was there.
 *
 * @param {object} args
 * @param {object} args.expectedRule  a declared rule
 * @param {object[]} args.groups      the live `conditionGroup` array, non-empty
 * @param {string} args.label         the rule's name as findings print it
 * @param {string} args.widened       what widening means for this kind of rule
 * @param {string} args.verb          what an offending group does to a request
 * @returns {string[]} findings; empty means every group is still in scope.
 */
function groupScopeFindings({ expectedRule, groups, label, widened, verb }) {
  const findings = []
  groups.forEach((group, index) => {
    const conditions = Array.isArray(group?.conditions) ? group.conditions : []
    const where = groups.length > 1 ? ` (condition group ${index + 1} of ${groups.length})` : ''
    if (conditions.length === 0) {
      findings.push(`${label}${where} has no conditions — that group matches every request`)
      return
    }
    // A rule may declare ALTERNATE group shapes. The console's machine-traffic
    // bypass is one hole with two mouths: eleven groups pin an exact path, and
    // one matches the `/api/health` prefix. Without this a legitimate shape
    // would read as decay; with it, a group still has to match SOME declared
    // shape, so an undeclared group is still caught.
    const alternates = alternateGroupsOf(expectedRule)
    const matchesAlternate = alternates.some((alt) =>
      conditions.some((actual) => conditionSatisfies(alt, actual)),
    )
    if (matchesAlternate) return

    for (const required of expectedRule.conditions) {
      const satisfied = conditions.some((actual) => conditionSatisfies(required, actual))
      if (satisfied) continue
      /*
       * Name what the offending group ACTUALLY matches.
       *
       * Without it the finding says only what is missing, which reads as "the
       * path condition was dropped" — and the reader goes looking for an open
       * door. The common reality is narrower and duller: one appended group
       * bypassing one undeclared path, often a route that has since been
       * deleted. It still widens the rule, so it is still a finding; naming
       * the path is what turns it into a one-minute fix instead of an
       * investigation against the live API.
       */
      const matches = conditions.map((actual) => describeLiveCondition(actual)).join(' AND ')
      findings.push(
        `${label}${where} NO LONGER REQUIRES ${describeCondition(required)} — ` +
          `${widened}; groups are OR'd, so every group must carry ` +
          `every condition. That group ${verb}: ${matches || '(nothing — it matches every request)'}`,
      )
    }
  })
  return findings
}

/** The alternate group shapes a rule declares, normalised to an array. */
function alternateGroupsOf(expectedRule) {
  return Array.isArray(expectedRule?.alsoRequiresGroups)
    ? expectedRule.alsoRequiresGroups
    : []
}

/**
 * The COVERAGE half (AGL-2520): everything the table declares must be carried
 * by some live group.
 *
 * The loop above walks live groups and asks whether each is permitted. This
 * one walks the DECLARATION and asks whether each part of it is present. Only
 * the two multi-mouth mechanisms need it, because a plain `conditions` entry
 * is already required of every group and a rule with no groups is reported
 * before this runs:
 *
 *  - `valueAnyOf` — an allowlist of the values the live groups may carry. Drop
 *    the `/robots.txt` group from the crawler rule and the five that remain
 *    all still carry a listed path, so the allowlist is satisfied while
 *    `robots.txt` is challenged.
 *  - `alsoRequiresGroups` — an alternate shape. Declared but absent is the
 *    state a new public path is in between the code landing and the live
 *    PATCH, and it is precisely then that a check is worth having.
 *
 * @param {object} expectedRule
 * @param {object[]} groups  the live `conditionGroup` array
 * @param {string} label     "bypass rule \"…\"", for the finding text
 * @returns {string[]} findings; empty means every declaration is present.
 */
function uncoveredDeclarations(expectedRule, groups, label) {
  const findings = []
  const carriedBySomeGroup = (required) =>
    groups.some((group) =>
      (Array.isArray(group?.conditions) ? group.conditions : []).some((actual) =>
        conditionSatisfies(required, actual),
      ),
    )

  for (const required of expectedRule.conditions ?? []) {
    if (!Array.isArray(required.valueAnyOf)) continue
    for (const value of required.valueAnyOf) {
      // Narrowed to the one value, so "some group carries a listed path" —
      // which the allowlist alone asks — becomes "some group carries THIS
      // path".
      const one = { ...required, valueAnyOf: undefined, value }
      if (carriedBySomeGroup(one)) continue
      findings.push(
        `${label} declares ${describeCondition(one)} but NO condition group carries it — ` +
          'the rule has lost a mouth, or never grew one it is declared to have. ' +
          'Everything reachable only through that path is challenged.',
      )
    }
  }

  for (const alternate of alternateGroupsOf(expectedRule)) {
    if (carriedBySomeGroup(alternate)) continue
    findings.push(
      `${label} declares an alternate group ${describeCondition(alternate)} but NO condition ` +
        'group carries it. A declared shape is REQUIRED, not merely permitted: add the group ' +
        'to the live rule with `PATCH rules.update`, or delete the declaration if it was wrong.',
    )
  }

  return findings
}

/** A live rule's rate-limit settings, or null when it carries none. */
export function rateLimitOf(rule) {
  const settings = rule?.action?.mitigate?.rateLimit
  return settings !== null && typeof settings === 'object' ? settings : null
}

/**
 * Assert one declared rate-limit rule against the live rule list.
 *
 * Takes the whole list rather than one rule because POSITION is part of the
 * assertion: a rate-limit rule behind the bypass it `precedes` is never
 * reached on the path they share, and reads back exactly like a working one
 * (see the header). Everything else is the rule's own shape — the window, the
 * limit and the key it counts by, what it does past the limit, a persistent
 * block nobody declared, and the same per-group scope a bypass is held to.
 *
 * @param {object} expectedRule  a `rateLimitRules` entry
 * @param {object[]} liveRules   the live config's `rules`, in evaluation order
 * @returns {string[]} findings; empty means present, shaped, scoped and placed.
 */
export function evaluateRateLimitRule(expectedRule, liveRules) {
  const findings = []
  const label = `rate-limit rule "${expectedRule.name}"`
  const rules = Array.isArray(liveRules) ? liveRules : []
  const index = rules.findIndex((rule) => rule?.name === expectedRule.name)
  if (index === -1) return [`${label} is MISSING — ${expectedRule.why ?? 'declared in the posture table'}`]
  const live = rules[index]

  if (live.active !== true) findings.push(`${label} is present but INACTIVE`)
  if (live.valid === false) findings.push(`${label} is marked invalid by Vercel`)

  const action = ruleAction(live)
  if (action !== 'rate_limit') {
    findings.push(`${label} no longer mitigates with "rate_limit" (found ${JSON.stringify(action)})`)
  }

  const settings = rateLimitOf(live)
  const declared = expectedRule.rateLimit
  if (settings === null) {
    findings.push(`${label} carries no rateLimit settings, so it counts nothing`)
  } else {
    for (const field of ['algo', 'window', 'limit']) {
      if (settings[field] === declared[field]) continue
      findings.push(
        `${label} has ${field} ${JSON.stringify(settings[field])}, declared ${JSON.stringify(declared[field])}`,
      )
    }
    const liveKeys = Array.isArray(settings.keys) ? [...settings.keys].sort() : []
    if (JSON.stringify(liveKeys) !== JSON.stringify([...declared.keys].sort())) {
      findings.push(
        `${label} counts by ${JSON.stringify(settings.keys ?? null)}, declared ${JSON.stringify(declared.keys)}`,
      )
    }
    const exceeded = settings.action ?? null
    if (exceeded !== expectedRule.exceeded) {
      const unanswerable =
        exceeded === 'challenge' || exceeded === 'deny'
          ? '. A challenge or a 403 past the limit is unanswerable for the crawlers and mail image proxies a path with a bypass behind it serves'
          : ''
      findings.push(
        `${label} answers ${JSON.stringify(exceeded)} past the limit, declared ` +
          `${JSON.stringify(expectedRule.exceeded)}${unanswerable}`,
      )
    }
  }

  // A persistent action blocks the ADDRESS, on every path, for its duration,
  // from the platform firewall in front of every rule. That is a different
  // control from a per-path limit, and it is not one anybody declared here.
  const duration = live.action?.mitigate?.actionDuration ?? null
  const declaredDuration = expectedRule.actionDuration ?? null
  if (duration !== declaredDuration && !(duration === '' && declaredDuration === null)) {
    findings.push(
      `${label} carries a persistent action of ${JSON.stringify(duration)}, declared ` +
        `${JSON.stringify(declaredDuration)}: an address past the limit is then blocked on every path for that long`,
    )
  }

  const groups = Array.isArray(live.conditionGroup) ? live.conditionGroup : []
  if (groups.length === 0) {
    findings.push(`${label} has NO condition groups — it would count every request on the project`)
  } else {
    findings.push(
      ...groupScopeFindings({
        expectedRule,
        groups,
        label,
        widened: 'the limit has widened to paths nobody measured it against',
        verb: 'counts',
      }),
    )
  }

  if (expectedRule.precedes !== undefined) {
    const bypassAt = rules.findIndex((rule) => rule?.name === expectedRule.precedes)
    // A missing bypass is reported by the bypass's own assertion; there is
    // nothing for this rule to be ahead of.
    if (bypassAt !== -1 && index > bypassAt) {
      findings.push(
        `${label} is evaluated AFTER "${expectedRule.precedes}" (rule ${index + 1} of ${rules.length}, ` +
          `the bypass is rule ${bypassAt + 1}). A matched bypass skips every later custom rule, so this ` +
          `counts nothing on the path they share. Move it with PATCH rules.priority, value ${bypassAt}.`,
      )
    }
  }

  return findings
}

/**
 * A bypass that can match a rate-limited path must sit BEHIND that limit
 * (AGL-4085). The rate limit's own `precedes` says the same thing about one
 * bypass that shares its path; this is the other direction, for a bypass whose
 * scope is not a path at all: the site import's header-and-user-agent rule
 * matches `/api/media/cdn` as readily as any page, and placed ahead of the
 * limit it would let every request it admits there go uncounted.
 *
 * @param {object} expectedRule  a declared bypass rule
 * @param {object[]} liveRules   the live config's `rules`, in evaluation order
 * @returns {string[]} findings; empty when it sits behind the rule it follows,
 *   or when either rule is missing (each has its own MISSING finding).
 */
export function followsFindings(expectedRule, liveRules) {
  if (expectedRule?.follows === undefined) return []
  const rules = Array.isArray(liveRules) ? liveRules : []
  const at = rules.findIndex((rule) => rule?.name === expectedRule.name)
  const limitAt = rules.findIndex((rule) => rule?.name === expectedRule.follows)
  if (at === -1 || limitAt === -1 || at > limitAt) return []
  return [
    `bypass rule "${expectedRule.name}" is evaluated BEFORE "${expectedRule.follows}" (rule ${at + 1} of ` +
      `${rules.length}, the limit is rule ${limitAt + 1}). A matched bypass skips every later custom rule, so ` +
      `a request it admits is never counted by that limit. Move it with PATCH rules.priority, value ${limitAt}.`,
  ]
}

/**
 * Evaluate one project.
 *
 * @param {object} args
 * @param {object} args.expected  an EXPECTED_POSTURE entry
 * @param {object|null} args.config  the live `.../config/active` body, or null
 *   when the API answered 404 (no config has ever been created).
 * @returns {{project: string, label: string, expect: string, ok: boolean,
 *   findings: string[], warnings: string[]}}
 */
export function evaluateProject({ expected, config }) {
  const findings = []
  const warnings = []
  const absent = config === null || config === undefined

  if (expected.expect === 'unprotected') {
    if (absent) {
      warnings.push(
        `UNPROTECTED (known gap): ${expected.serves ?? expected.project} has no WAF configuration. ${expected.gap}`,
      )
    } else {
      // The table said there is nothing here. There is something here. Either
      // the gap was closed (good — record it) or a config appeared that nobody
      // declared (bad). Both demand a table edit, so both are failures; what
      // must never happen is this drifting unnoticed.
      const bot = config.managedRules?.[BOT_PROTECTION]
      findings.push(
        `the posture table declares "${expected.project}" an UNPROTECTED known gap, but a live ` +
          `firewall config now exists (firewallEnabled=${config.firewallEnabled}, ` +
          `bot_protection=${JSON.stringify(bot ?? null)}). If protection was deliberately ` +
          "enabled, move this entry to expect: 'protected' and declare its bypass rules.",
      )
    }
    return {
      project: expected.project,
      label: expected.label ?? expected.project,
      expect: expected.expect,
      ok: findings.length === 0,
      findings,
      warnings,
    }
  }

  // expect === 'protected'
  if (absent) {
    findings.push(
      'NO firewall configuration exists at all (the API answers 404 and reports zero versions). ' +
        'Bot protection is not merely off — it has never been configured.',
    )
    return {
      project: expected.project,
      label: expected.label ?? expected.project,
      expect: expected.expect,
      ok: false,
      findings,
      warnings,
    }
  }

  if (config.firewallEnabled !== true) {
    findings.push(`firewallEnabled is ${JSON.stringify(config.firewallEnabled)}, expected true — every rule below is inert`)
  }

  const bot = config.managedRules?.[BOT_PROTECTION]
  if (bot === null || bot === undefined) {
    findings.push(
      'managedRules.bot_protection is ABSENT. This is the exact fingerprint of a PUT to ' +
        '/v1/security/firewall/config: a 200 response, the custom rules intact, and the managed ' +
        'ruleset deleted. Restore with PATCH managedRules.update (see the header of this file).',
    )
  } else {
    if (bot.active !== true) findings.push(`managedRules.bot_protection.active is ${JSON.stringify(bot.active)}, expected true`)
    if (bot.action !== 'challenge') {
      findings.push(`managedRules.bot_protection.action is ${JSON.stringify(bot.action)}, expected "challenge"`)
    }
  }

  const liveRules = Array.isArray(config.rules) ? config.rules : []
  for (const expectedRule of expected.bypassRules) {
    const live = liveRules.find((r) => r?.name === expectedRule.name) ?? null
    findings.push(...evaluateRule(expectedRule, live))
  }
  for (const expectedLimit of expected.rateLimitRules ?? []) {
    findings.push(...evaluateRateLimitRule(expectedLimit, liveRules))
  }
  for (const expectedRule of expected.bypassRules) {
    findings.push(...followsFindings(expectedRule, liveRules))
  }

  // An undeclared bypass rule is an undeclared hole. Report it even though
  // every declared rule checked out.
  const declared = new Set(expected.bypassRules.map((r) => r.name))
  for (const live of liveRules) {
    if (declared.has(live?.name)) continue
    if (ruleAction(live) !== 'bypass') continue
    if (live?.active !== true) continue
    findings.push(
      `UNDECLARED active bypass rule "${live?.name ?? live?.id ?? '(unnamed)'}" — every hole through ` +
        'bot protection must be declared in the posture table so its scope is asserted',
    )
  }

  return {
    project: expected.project,
    label: expected.label ?? expected.project,
    expect: expected.expect,
    ok: findings.length === 0,
    findings,
    warnings,
  }
}

/**
 * Evaluate every project.
 *
 * @param {object} args
 * @param {Array} args.table  posture entries (defaults to EXPECTED_POSTURE)
 * @param {Map<string, object|null>} args.configs  project name → live config (null = 404)
 * @param {boolean} [args.strict]  treat known gaps as failures
 */
export function evaluatePosture({ table = EXPECTED_POSTURE, configs, strict = false }) {
  const projects = table.map((expected) =>
    evaluateProject({ expected, config: configs.get(expected.project) ?? null }),
  )
  const failed = projects.filter((p) => !p.ok)
  const gaps = projects.filter((p) => p.warnings.length > 0)
  return {
    projects,
    strict,
    ok: failed.length === 0 && (!strict || gaps.length === 0),
    failedCount: failed.length,
    gapCount: gaps.length,
  }
}

/** Render the verdict. Contains no secret values by construction. */
export function formatReport(result) {
  const lines = []
  for (const project of result.projects) {
    const status = project.ok ? (project.warnings.length > 0 ? 'GAP ' : 'OK  ') : 'FAIL'
    lines.push(`${status} ${project.project} (${project.label})`)
    for (const warning of project.warnings) lines.push(`       ⚠ ${warning}`)
    for (const finding of project.findings) lines.push(`       ✗ ${finding}`)
  }
  lines.push('')
  lines.push(
    `${result.projects.length - result.failedCount} of ${result.projects.length} projects match the ` +
      `declared posture; ${result.gapCount} known gap(s)${result.strict ? ', failed under --strict' : ''}.`,
  )
  if (result.failedCount > 0) {
    lines.push('')
    lines.push('If bot_protection went missing, do NOT repair it with PUT — PUT deletes managed')
    lines.push('rules and still answers 200. Use:')
    lines.push('  PATCH /v1/security/firewall/config?projectId=<p>&teamId=<t>')
    lines.push('  { "action": "managedRules.update", "id": "bot_protection",')
    lines.push('    "value": { "active": true, "action": "challenge" } }')
  }
  return lines.join('\n')
}

/**
 * Read one project's ACTIVE firewall config.
 *
 * 404 is not an error here: it is the API's way of saying no config has ever
 * been created, which is a real posture and must reach the evaluator rather
 * than aborting the run. Everything else is an operational failure (exit 2) —
 * a checker that cannot see must never report clean.
 *
 * @returns {Promise<{ok: boolean, config: object|null, status: number, error: string|null}>}
 */
export async function fetchFirewallConfig({ token, projectId, teamId = TEAM_SCOPE, fetchImpl = fetch }) {
  const url =
    'https://api.vercel.com/v1/security/firewall/config/active' +
    `?projectId=${encodeURIComponent(projectId)}&teamId=${encodeURIComponent(teamId)}`
  let response
  try {
    response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } })
  } catch (error) {
    return { ok: false, config: null, status: 0, error: `request failed: ${error?.message ?? error}` }
  }
  if (response.status === 404) return { ok: true, config: null, status: 404, error: null }
  if (!response.ok) {
    let detail = ''
    try {
      detail = `: ${JSON.stringify((await response.json())?.error ?? {})}`
    } catch {
      // Non-JSON body — the status alone is the signal.
    }
    return { ok: false, config: null, status: response.status, error: `HTTP ${response.status}${detail}` }
  }
  try {
    return { ok: true, config: await response.json(), status: response.status, error: null }
  } catch (error) {
    return { ok: false, config: null, status: response.status, error: `unparseable body: ${error?.message ?? error}` }
  }
}
